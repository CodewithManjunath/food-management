import { Queue, Worker, type Job } from "bullmq";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { redis } from "./redis.js";
import { distanceKm, rankCandidates, type MatchCandidate } from "./matching.js";
import { isFoodSafeToHandle } from "./expiry.js";
import { moderateEvent, verifyOrganisation } from "./verification.js";
import { numericSetting } from "./settings.js";
import { deliverNotification } from "./notification-delivery.js";
import { paymentsQueue, processPaymentJob } from "./payments.js";
import { estimateImpact } from "./impact-metrics.js";

const matchingQueue = new Queue("matching", { connection: redis });
const deliveryQueue = new Queue("delivery", { connection: redis });
const notificationQueue = new Queue("notifications", { connection: redis });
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
    FROM "organisations" o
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
  await matchingQueue.add("offer-timeout", { postId, offerId: offer.id }, {
    jobId: `offer-timeout:${offer.id}`,
    delay: offerMinutes * 60_000,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
  });
  log("info", "Donation offered to next match", {
    postId, organisationId: next.id, sequence, score: next.score,
  });
}

async function processMatching(job: Job) {
  if (job.name === "match-donation") {
    await offerNext(job.data.foodPostId);
    return;
  }
  if (job.name === "offer-timeout") {
    const changed = await prisma.matchOffer.updateMany({
      where: { id: job.data.offerId, status: "OFFERED", responseDeadline: { lte: new Date() } },
      data: { status: "TIMED_OUT", respondedAt: new Date() },
    });
    if (changed.count) await offerNext(job.data.postId);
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
  await deliveryQueue.add("volunteer-timeout", { deliveryId }, {
    jobId: `volunteer-timeout:${delivery.id}:${deadline.getTime()}`,
    delay: volunteerAcceptMinutes * 60_000,
    attempts: 5,
  });
}

async function processDelivery(job: Job) {
  if (job.name === "assign-volunteer") {
    await assignVolunteer(job.data.deliveryId);
    return;
  }
  if (job.name === "volunteer-timeout") {
    const delivery = await prisma.delivery.findUnique({ where: { id: job.data.deliveryId } });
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
    await deliveryQueue.add("assign-volunteer", { deliveryId: delivery.id }, {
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

async function processNotifications(job: Job) {
  if (job.name === "expire-food") await expireFood();
  if (job.name === "send-notification") {
    await deliverNotification(job.data.notificationId, job.attemptsMade + 1 >= Number(job.opts.attempts || 1));
  }
}

async function dispatchQueuedNotifications() {
  const pending = await prisma.notification.findMany({
    where: { status: "QUEUED", scheduledAt: { lte: new Date() } },
    select: { id: true },
    take: 100,
  });
  for (const notification of pending) {
    await notificationQueue.add("send-notification", { notificationId: notification.id }, {
      jobId: `notification:${notification.id}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: 1000,
    });
  }
}

async function processVerification(job: Job) {
  if (job.name === "verify-organisation") await verifyOrganisation(job.data.organisationId);
  if (job.name === "verify-event") await moderateEvent(job.data.eventId);
}

async function processScheduled(job: Job) {
  if (job.name === "expire-food-schedule") await notificationQueue.add("expire-food", {});
  if (job.name === "dispatch-notifications-schedule") await dispatchQueuedNotifications();
  if (job.name === "reconcile-payments-schedule") {
    await paymentsQueue.add("reconcile-payments", {}, {
      jobId: `reconcile:${new Date().toISOString().slice(0, 10)}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 30_000 },
    });
  }
  if (job.name === "dispatch-payouts-schedule") {
    await paymentsQueue.add("dispatch-payouts", {}, {
      jobId: `payout-dispatch:${new Date().toISOString().slice(0, 10)}:${new Date().getUTCHours()}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 10_000 },
    });
  }
  if (job.name === "generate-impact-report-schedule") {
    const now = new Date();
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const period = job.data.period === "MONTHLY" ? "MONTHLY" : "WEEKLY";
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
}

async function processPayments(job: Job) {
  await processPaymentJob(job);
}

const workers = [
  new Worker("matching", processMatching, { connection: redis, concurrency: 8 }),
  new Worker("delivery", processDelivery, { connection: redis, concurrency: 8 }),
  new Worker("notifications", processNotifications, { connection: redis, concurrency: 4 }),
  new Worker("verification", processVerification, { connection: redis, concurrency: 2 }),
  new Worker("payments", processPayments, { connection: redis, concurrency: 4 }),
  new Worker("scheduled", processScheduled, { connection: redis, concurrency: 2 }),
];

for (const worker of workers) {
  worker.on("completed", (job) => log("info", "Job completed", { queue: worker.name, jobId: job.id }));
  worker.on("failed", (job, error) => log("error", "Job failed", {
    queue: worker.name, jobId: job?.id, error: error.message,
  }));
}

const scheduled = new Queue("scheduled", { connection: redis });
await scheduled.upsertJobScheduler("expire-food-every-five-minutes", { every: 5 * 60_000 }, {
  name: "expire-food-schedule", data: {},
});
await scheduled.upsertJobScheduler("weekly-impact-report", { pattern: "0 8 * * 1", tz: "Asia/Kolkata" }, {
  name: "generate-impact-report-schedule", data: { period: "WEEKLY" },
});
await scheduled.upsertJobScheduler("monthly-impact-report", { pattern: "0 8 1 * *", tz: "Asia/Kolkata" }, {
  name: "generate-impact-report-schedule", data: { period: "MONTHLY" },
});
await scheduled.upsertJobScheduler("daily-payment-reconciliation", { pattern: "0 2 * * *", tz: "Asia/Kolkata" }, {
  name: "reconcile-payments-schedule", data: {},
});
await scheduled.upsertJobScheduler("dispatch-notifications-every-minute", { every: 60_000 }, {
  name: "dispatch-notifications-schedule", data: {},
});
await scheduled.upsertJobScheduler("dispatch-payouts-every-five-minutes", { every: 5 * 60_000 }, {
  name: "dispatch-payouts-schedule", data: {},
});
log("info", "GoodFood worker started", { queues: workers.map(({ name }) => name) });

async function shutdown(signal: string) {
  log("info", "Worker shutting down", { signal });
  await Promise.all(workers.map((worker) => worker.close()));
  await scheduled.close();
  await Promise.all([prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
