import { pathToFileURL } from "node:url";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { enqueueJob } from "./job-queue.js";
import { jobString, retryDelayMs, type QueueJob } from "./job-utils.js";
import { distanceKm, rankCandidates, type MatchCandidate } from "./matching.js";
import { isFoodSafeToHandle } from "./expiry.js";
import { moderateEvent, verifyOrganisation } from "./verification.js";
import { numericSetting } from "./settings.js";
import { deliverNotification } from "./notification-delivery.js";
import { processPaymentJob } from "./payments.js";
import { estimateImpact } from "./impact-metrics.js";

const fallbackRadiusKm = Number(process.env.MATCH_RADIUS_KM || 25);
const fallbackOfferMinutes = Number(process.env.MATCH_RESPONSE_TIMEOUT_MINUTES || 10);
const fallbackVolunteerAcceptMinutes = Number(process.env.VOLUNTEER_ACCEPT_TIMEOUT_MINUTES || 5);

function log(level: string, message: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, message, at: new Date().toISOString(), ...data }));
}

async function offerNext(postId: string) {
  const radiusKm = await numericSetting("matching.radiusKm", fallbackRadiusKm);
  const offerMinutes = await numericSetting("matching.responseTimeoutMinutes", fallbackOfferMinutes);
  const post = await prisma.foodPost.findUnique({ where: { id: postId } });
  if (!post || post.kind !== "DONATION" || post.status === "DELIVERED" ||
      post.status === "CANCELLED" || post.status === "EXPIRED" || post.consumeBy <= new Date()) return;

  const priorOffers = await prisma.matchOffer.findMany({
    where: { foodPostId: post.id },
    select: { organisationId: true, sequence: true },
  });
  const excluded = priorOffers.map((offer) => offer.organisationId);
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    latitude: number;
    longitude: number;
    capacityKg: number | null;
    verificationStatus: MatchCandidate["verificationStatus"];
    trustTier: number;
    dailyVolumeLimit: number | null;
    distanceKm: number;
  }>>(Prisma.sql`
    SELECT
      o."id"::text AS "id",
      o."latitude"::float8 AS "latitude",
      o."longitude"::float8 AS "longitude",
      o."capacityKg"::float8 AS "capacityKg",
      o."verificationStatus"::text AS "verificationStatus",
      o."trustTier" AS "trustTier",
      o."dailyVolumeLimit" AS "dailyVolumeLimit",
      ST_Distance(
        o."location",
        ST_SetSRID(ST_MakePoint(${Number(post.longitude)}, ${Number(post.latitude)}), 4326)::geography
      ) / 1000.0 AS "distanceKm"
    FROM "goodfood_platform"."organisations" o
    WHERE o."isActive" = true
      AND o."verificationStatus" IN ('VERIFIED', 'LIMITED')
      AND o."location" IS NOT NULL
      AND ST_DWithin(
        o."location",
        ST_SetSRID(ST_MakePoint(${Number(post.longitude)}, ${Number(post.latitude)}), 4326)::geography,
        ${radiusKm * 1000}
      )
      ${excluded.length ? Prisma.sql`AND o."id" NOT IN (${Prisma.join(excluded)})` : Prisma.empty}
  `);
  const ranked = rankCandidates({
    latitude: Number(post.latitude),
    longitude: Number(post.longitude),
    quantity: Number(post.quantity),
    consumeBy: post.consumeBy,
  }, rows, radiusKm);
  const next = ranked[0];
  if (!next) {
    log("info", "No eligible organisation found for donation", { postId: post.id });
    return;
  }

  const sequence = Math.max(0, ...priorOffers.map((offer) => offer.sequence)) + 1;
  const deadline = new Date(Date.now() + offerMinutes * 60_000);
  const offer = await prisma.matchOffer.create({
    data: {
      foodPostId: post.id,
      organisationId: next.id,
      sequence,
      score: next.score,
      distanceKm: next.distanceKm,
      responseDeadline: deadline,
    },
  });
  await prisma.foodPost.updateMany({
    where: { id: post.id, status: "OPEN" },
    data: { status: "MATCHED" },
  });
  await prisma.notification.create({
    data: {
      userId: (await prisma.organisation.findUniqueOrThrow({
        where: { id: next.id }, select: { ownerId: true },
      })).ownerId,
      channel: "IN_APP",
      templateKey: "food_match_offer",
      payload: { postId: post.id, offerId: offer.id, title: post.title, distanceKm: next.distanceKm },
      dedupeKey: `match-offer:${offer.id}`,
    },
  });
  await enqueueJob("matching", "offer-timeout", { postId, offerId: offer.id }, {
    jobId: `offer-timeout:${offer.id}`,
    delay: offerMinutes * 60_000,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
  });
  log("info", "Donation offered to next match", {
    postId, organisationId: next.id, sequence, score: next.score,
  });
}

async function processMatching(job: QueueJob) {
  if (job.name === "match-donation") {
    await offerNext(jobString(job, "foodPostId"));
    return;
  }
  if (job.name === "offer-timeout") {
    const changed = await prisma.matchOffer.updateMany({
      where: { id: jobString(job, "offerId"), status: "OFFERED", responseDeadline: { lte: new Date() } },
      data: { status: "TIMED_OUT", respondedAt: new Date() },
    });
    if (changed.count) await offerNext(jobString(job, "postId"));
  }
}

async function notifyVolunteer(deliveryId: string, volunteerId: string) {
  await prisma.notification.create({
    data: {
      userId: volunteerId,
      channel: "IN_APP",
      templateKey: "delivery_assignment",
      payload: { deliveryId },
      dedupeKey: `delivery-assignment:${deliveryId}:${volunteerId}`,
    },
  });
}

async function assignVolunteer(deliveryId: string) {
  const radiusKm = await numericSetting("dispatch.radiusKm", fallbackRadiusKm);
  const volunteerAcceptMinutes = await numericSetting(
    "dispatch.acceptTimeoutMinutes",
    fallbackVolunteerAcceptMinutes,
  );
  const delivery = await prisma.delivery.findUnique({
    where: { id: deliveryId },
    include: { foodPost: true },
  });
  if (!delivery || !["ASSIGNING", "FAILED"].includes(delivery.status)) return;
  if (!isFoodSafeToHandle(delivery.foodPost.status, delivery.foodPost.consumeBy)) {
    await prisma.delivery.update({ where: { id: delivery.id }, data: { status: "FAILED", failureReason: "Food has expired" } });
    await prisma.foodPost.updateMany({ where: { id: delivery.foodPostId, status: { not: "DELIVERED" } }, data: { status: "EXPIRED" } });
    return;
  }

  const volunteers = await prisma.user.findMany({
    where: {
      role: "VOLUNTEER",
      status: "ACTIVE",
      isAvailable: true,
      latitude: { not: null },
      longitude: { not: null },
      deliveries: { none: { status: { in: ["ASSIGNED", "ACCEPTED", "PICKED_UP"] } } },
    },
    select: { id: true, latitude: true, longitude: true },
    take: 500,
  });
  const nearest = volunteers
    .map((volunteer) => ({
      ...volunteer,
      distance: distanceKm(
        Number(delivery.foodPost.latitude), Number(delivery.foodPost.longitude),
        Number(volunteer.latitude), Number(volunteer.longitude),
      ),
    }))
    .filter((volunteer) => volunteer.distance <= radiusKm)
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))[0];
  if (!nearest) {
    log("info", "No available volunteer within dispatch radius", { deliveryId });
    return;
  }
  const deadline = new Date(Date.now() + volunteerAcceptMinutes * 60_000);
  const update = await prisma.delivery.updateMany({
    where: { id: delivery.id, status: { in: ["ASSIGNING", "FAILED"] } },
    data: {
      volunteerId: nearest.id,
      status: "ASSIGNED",
      assignedAt: new Date(),
      acceptDeadline: deadline,
    },
  });
  if (!update.count) return;
  await notifyVolunteer(delivery.id, nearest.id);
  await enqueueJob("delivery", "volunteer-timeout", { deliveryId }, {
    jobId: `volunteer-timeout:${delivery.id}:${deadline.getTime()}`,
    delay: volunteerAcceptMinutes * 60_000,
    attempts: 5,
  });
}

async function processDelivery(job: QueueJob) {
  if (job.name === "assign-volunteer") {
    await assignVolunteer(jobString(job, "deliveryId"));
    return;
  }
  if (job.name === "volunteer-timeout") {
    const deliveryId = jobString(job, "deliveryId");
    const delivery = await prisma.delivery.findUnique({ where: { id: deliveryId } });
    if (!delivery || delivery.status !== "ASSIGNED" ||
        !delivery.acceptDeadline || delivery.acceptDeadline > new Date()) return;
    const previousVolunteerId = delivery.volunteerId;
    await prisma.delivery.updateMany({
      where: { id: delivery.id, status: "ASSIGNED", acceptDeadline: { lte: new Date() } },
      data: { status: "ASSIGNING", volunteerId: null, assignedAt: null, acceptDeadline: null },
    });
    if (previousVolunteerId) {
      await prisma.user.updateMany({ where: { id: previousVolunteerId }, data: { isAvailable: true } });
    }
    await enqueueJob("delivery", "assign-volunteer", { deliveryId: delivery.id }, {
      jobId: `reassign:${delivery.id}:${Date.now()}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 1000 },
    });
  }
}

async function expireFood() {
  const now = new Date();
  const expired = await prisma.foodPost.findMany({
    where: { status: { in: ["OPEN", "MATCHED", "CLAIMED", "PICKED_UP"] }, consumeBy: { lte: now } },
    select: { id: true },
    take: 1000,
  });
  if (!expired.length) return;
  const ids = expired.map(({ id }) => id);
  await prisma.$transaction([
    prisma.foodPost.updateMany({ where: { id: { in: ids } }, data: { status: "EXPIRED" } }),
    prisma.matchOffer.updateMany({ where: { foodPostId: { in: ids }, status: "OFFERED" }, data: { status: "CANCELLED" } }),
    prisma.delivery.updateMany({
      where: { foodPostId: { in: ids }, status: { in: ["ASSIGNING", "ASSIGNED", "ACCEPTED", "PICKED_UP"] } },
      data: { status: "FAILED", failureReason: "Food consume-by time passed" },
    }),
  ]);
  log("info", "Expired food posts hidden", { count: ids.length });
}

async function processNotifications(job: QueueJob) {
  if (job.name === "expire-food") await expireFood();
  if (job.name === "dispatch-notifications") await dispatchQueuedNotifications();
  if (job.name === "send-notification") {
    await deliverNotification(
      jobString(job, "notificationId"),
      job.attemptsMade + 1 >= job.opts.attempts,
    );
  }
}

async function dispatchQueuedNotifications() {
  const pending = await prisma.notification.findMany({
    where: { status: "QUEUED", scheduledAt: { lte: new Date() } },
    select: { id: true },
    take: 100,
  });
  for (const notification of pending) {
    await enqueueJob("notifications", "send-notification", { notificationId: notification.id }, {
      jobId: `notification:${notification.id}`,
      attempts: 5,
    });
  }
}

async function processVerification(job: QueueJob) {
  if (job.name === "verify-organisation") await verifyOrganisation(jobString(job, "organisationId"));
  if (job.name === "verify-event") await moderateEvent(jobString(job, "eventId"));
}

async function generateImpactReport(period: "WEEKLY" | "MONTHLY") {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end);
  if (period === "MONTHLY") start.setUTCMonth(start.getUTCMonth() - 1);
  else start.setUTCDate(start.getUTCDate() - 7);
  const groups = await prisma.foodPost.groupBy({
    by: ["quantityUnit"],
    where: {
      kind: "DONATION",
      status: "DELIVERED",
      updatedAt: { gte: start, lt: end },
    },
    _sum: { quantity: true },
    _count: { _all: true },
  });
  const quantities = Object.fromEntries(groups.map((group) => [
    group.quantityUnit,
    Number(group._sum.quantity || 0),
  ]));
  const mealsPerKg = await numericSetting("impact.mealsPerKg", 2);
  const co2KgPerKg = await numericSetting("impact.co2KgPerKg", 2.5);
  const impact = estimateImpact(quantities, mealsPerKg, co2KgPerKg);
  const [deliveryGroups, deliveryCount] = await Promise.all([
    prisma.delivery.groupBy({
      by: ["organisationId"],
      where: { status: "DELIVERED", deliveredAt: { gte: start, lt: end } },
      _count: { _all: true },
    }),
    prisma.delivery.count({ where: { status: "DELIVERED", deliveredAt: { gte: start, lt: end } } }),
  ]);
  const deliveries = deliveryCount;
  const ngosServed = deliveryGroups.length;
  await prisma.impactReport.upsert({
    where: { period_periodStart_periodEnd: { period, periodStart: start, periodEnd: end } },
    update: { metrics: { ...impact, estimated: true, quantitiesByUnit: quantities, deliveries, ngosServed } },
    create: {
      period,
      periodStart: start,
      periodEnd: end,
      metrics: { ...impact, estimated: true, quantitiesByUnit: quantities, deliveries, ngosServed },
    },
  });
  const recipients = await prisma.user.findMany({
    where: { status: "ACTIVE", OR: [{ role: "ADMIN" }, { reportsOptIn: true }] },
    select: { id: true },
    take: 1000,
  });
  await prisma.notification.createMany({
    data: recipients.map(({ id }) => ({
      userId: id,
      channel: "EMAIL" as const,
      templateKey: "impact_report",
      payload: { period, start, end, ...impact, estimated: true, deliveries, ngosServed },
      dedupeKey: `impact-report:${period}:${start.toISOString()}:${id}`,
    })),
    skipDuplicates: true,
  });
}

type ClaimedJob = {
  id: string;
  queue: string;
  name: string;
  payload: Prisma.JsonValue;
  attempts: number;
  maxAttempts: number;
  retryDelayMs: number;
}

function payloadRecord(payload: Prisma.JsonValue): Record<string, unknown> {
  if (payload === null || Array.isArray(payload) || typeof payload !== "object") {
    throw new Error("Background job payload must be a JSON object");
  }
  return payload;
}

async function runJob(job: QueueJob) {
  if (job.queue === "matching") return processMatching(job);
  if (job.queue === "delivery") return processDelivery(job);
  if (job.queue === "notifications") return processNotifications(job);
  if (job.queue === "verification") return processVerification(job);
  if (job.queue === "payments") return processPaymentJob(job);
  throw new Error(`Unknown background job queue "${job.queue}"`);
}

function indiaTime(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

async function enqueueScheduledJobs(now: Date) {
  const time = indiaTime(now);
  const minute = Number(time.minute);
  const hour = Number(time.hour);
  const date = `${time.year}-${time.month}-${time.day}`;
  const minuteKey = `${date}:${time.hour}:${time.minute}`;
  await enqueueJob("notifications", "dispatch-notifications", {}, {
    jobId: `dispatch-notifications:${minuteKey}`,
    attempts: 3,
  });
  if (minute % 5 === 0) {
    await enqueueJob("notifications", "expire-food", {}, {
      jobId: `expire-food:${date}:${time.hour}:${time.minute}`,
    });
    await enqueueJob("payments", "dispatch-payouts", {}, {
      jobId: `payout-dispatch:${date}:${time.hour}:${time.minute}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 10_000 },
    });
  }
  if (hour === 2 && minute === 0) {
    await enqueueJob("payments", "reconcile-payments", {}, {
      jobId: `reconcile:${date}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 30_000 },
    });
  }
  if (hour === 8 && minute === 0 && time.weekday === "Mon") {
    await enqueueJob("reports", "generate-impact-report", { period: "WEEKLY" }, {
      jobId: `impact-report:WEEKLY:${date}`,
    });
  }
  if (hour === 8 && minute === 0 && time.day === "01") {
    await enqueueJob("reports", "generate-impact-report", { period: "MONTHLY" }, {
      jobId: `impact-report:MONTHLY:${date}`,
    });
  }
}

export async function processJobBatch(limit = 10) {
  const now = new Date();
  await enqueueScheduledJobs(now);
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "goodfood_platform"."background_jobs"
    SET
      "status" = CASE WHEN "attempts" >= "maxAttempts" THEN 'FAILED'::"goodfood_platform"."BackgroundJobStatus" ELSE 'PENDING'::"goodfood_platform"."BackgroundJobStatus" END,
      "scheduledAt" = NOW(),
      "startedAt" = NULL,
      "lastError" = COALESCE("lastError", 'Recovered abandoned job after worker timeout')
    WHERE "status" = 'PROCESSING'::"goodfood_platform"."BackgroundJobStatus"
      AND "startedAt" < NOW() - INTERVAL '10 minutes'
  `);
  await prisma.backgroundJob.deleteMany({
    where: { status: "COMPLETED", completedAt: { lt: new Date(now.getTime() - 30 * 24 * 60 * 60_000) } },
  });
  const jobs = await prisma.$queryRaw<ClaimedJob[]>(Prisma.sql`
    WITH candidates AS (
      SELECT "id"
      FROM "goodfood_platform"."background_jobs"
      WHERE "status" = 'PENDING'::"goodfood_platform"."BackgroundJobStatus"
        AND "scheduledAt" <= NOW()
      ORDER BY "scheduledAt", "createdAt"
      FOR UPDATE SKIP LOCKED
      LIMIT ${Math.max(1, Math.min(50, Math.trunc(limit)))}
    )
    UPDATE "goodfood_platform"."background_jobs" AS jobs
    SET
      "status" = 'PROCESSING'::"goodfood_platform"."BackgroundJobStatus",
      "attempts" = jobs."attempts" + 1,
      "startedAt" = NOW()
    FROM candidates
    WHERE jobs."id" = candidates."id"
    RETURNING jobs."id", jobs."queue", jobs."name", jobs."payload", jobs."attempts", jobs."maxAttempts", jobs."retryDelayMs"
  `);
  let completed = 0;
  let failed = 0;
  for (const job of jobs) {
    try {
      if (job.queue === "reports" && job.name === "generate-impact-report") {
        const period = payloadRecord(job.payload).period;
        if (period !== "WEEKLY" && period !== "MONTHLY") {
          throw new Error("Impact report job has an invalid period");
        }
        await generateImpactReport(period);
      } else {
        await runJob({
          id: job.id,
          queue: job.queue,
          name: job.name,
          data: payloadRecord(job.payload),
          attemptsMade: job.attempts - 1,
          opts: { attempts: job.maxAttempts },
        });
      }
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: { status: "COMPLETED", completedAt: new Date(), startedAt: null, lastError: null },
      });
      completed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown job error";
      const terminal = job.attempts >= job.maxAttempts;
      const retryDelay = retryDelayMs(job.retryDelayMs, job.attempts);
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: {
          status: terminal ? "FAILED" : "PENDING",
          scheduledAt: new Date(Date.now() + retryDelay),
          startedAt: null,
          lastError: message.slice(0, 2000),
        },
      });
      if (terminal) failed += 1;
      log("error", "Background job failed", { queue: job.queue, jobId: job.id, terminal, error: message });
    }
  }
  return { claimed: jobs.length, completed, failed };
}

async function startWorker() {
  log("info", "GoodFood database worker started");
  while (true) {
    try {
      await processJobBatch(25);
    } catch (error) {
      log("error", "Worker batch failed", {
        error: error instanceof Error ? error.message : "Unknown worker error",
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await startWorker();
}
