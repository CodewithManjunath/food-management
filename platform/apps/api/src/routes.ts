import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { deliveryQueue, matchingQueue, verificationQueue } from "./queues.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";
import { adminRouter } from "./admin-routes.js";
import { deliveryRouter } from "./delivery-routes.js";
import { paymentRouter } from "./payment-routes.js";
import { uploadRouter } from "./upload-routes.js";
import { moderationRouter } from "./moderation-routes.js";
import { supportRouter } from "./support-routes.js";
import { notificationRouter } from "./notification-routes.js";
import { inspectObject, signDownload } from "./storage.js";

export const router = Router();
router.use(deliveryRouter);
router.use("/admin", adminRouter);
router.use("/contributions", paymentRouter);
router.use(uploadRouter);
router.use(moderationRouter);
router.use(supportRouter);
router.use(notificationRouter);

const publicRoles = ["DONOR", "NGO", "VOLUNTEER", "ORGANISATION"] as const;
const bootstrapSchema = z.object({
  name: z.string().trim().min(2).max(120),
  role: z.enum(publicRoles).default("DONOR"),
  organisation: z.object({
    type: z.enum(["NGO", "NONPROFIT", "RESTAURANT", "CATERER", "EVENT_HOST", "OTHER"]),
    legalName: z.string().trim().min(2).max(200),
    displayName: z.string().trim().min(2).max(160),
    registrationNumber: z.string().trim().max(100).optional(),
  }).optional(),
});

const postSchema = z.object({
  kind: z.enum(["DONATION", "REQUEST"]),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(2000).optional(),
  foodType: z.string().trim().min(2).max(120),
  quantity: z.number().positive().max(100000),
  quantityUnit: z.enum(["kg", "meals", "portions"]).default("kg"),
  diet: z.enum(["VEGETARIAN", "NON_VEGETARIAN", "VEGAN", "UNKNOWN"]).default("UNKNOWN"),
  packaging: z.enum(["SEALED", "FOOD_GRADE", "REUSABLE", "LOOSE", "OTHER"]),
  preparedAt: z.string().datetime().optional(),
  consumeBy: z.string().datetime(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  pickupAddress: z.string().trim().max(500).optional(),
  safetyNotes: z.string().trim().max(1000).optional(),
  photoKeys: z.array(z.string().min(1).max(500)).max(3).default([]),
});

const eventSchema = z.object({
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().min(10).max(4000),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().optional(),
  address: z.string().trim().min(3).max(500),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

router.get("/health/live", (_req, res) => res.json({ status: "ok" }));

router.get("/health/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ready" });
  } catch {
    res.status(503).json({ status: "not_ready" });
  }
});

router.get("/posts", async (_req, res) => {
  const posts = await prisma.foodPost.findMany({
    where: { kind: "DONATION", status: { in: ["OPEN", "MATCHED"] }, consumeBy: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true, title: true, description: true, foodType: true, quantity: true,
      quantityUnit: true, diet: true, packaging: true, consumeBy: true,
      latitude: true, longitude: true, pickupAddress: true, createdAt: true,
      photoKeys: true,
    },
  });
  const publicPosts = await Promise.all(posts.map(async (post) => ({
    ...post,
    latitude: Math.round(Number(post.latitude) * 100) / 100,
    longitude: Math.round(Number(post.longitude) * 100) / 100,
    pickupAddress: null,
    photoUrls: await Promise.all(post.photoKeys.map(signDownload)),
    photoKeys: undefined,
  })));
  res.json(publicPosts);
});

router.post("/auth/bootstrap", requireIdentity, async (req, res) => {
  const parsed = bootstrapSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid profile" });
  if (!req.identity) return res.status(401).json({ error: "Authentication required" });

  const existing = await prisma.user.findUnique({ where: { authSubject: req.identity.subject } });
  let user = existing;
  if (!user) {
    const role = parsed.data.role;
    user = await prisma.user.create({
      data: {
        authSubject: req.identity.subject,
        email: req.identity.email,
        name: parsed.data.name,
        role,
      },
    });
  }

  if (["NGO", "ORGANISATION"].includes(user.role) && parsed.data.organisation) {
    await prisma.organisation.upsert({
      where: { ownerId: user.id },
      update: {},
      create: {
        ownerId: user.id,
        type: parsed.data.organisation.type,
        legalName: parsed.data.organisation.legalName,
        displayName: parsed.data.organisation.displayName,
        registrationNumber: parsed.data.organisation.registrationNumber ?? null,
      },
    });
  }

  const profile = await prisma.user.findUnique({
    where: { id: user.id },
    include: { organisation: true },
  });
  res.status(existing ? 200 : 201).json(profile);
});

router.get("/me", requireIdentity, loadAppUser, (req, res) => res.json(req.appUser));

router.put("/me/preferences", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = z.object({ reportsOptIn: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose whether to receive impact reports" });
  const profile = await prisma.user.update({
    where: { id: req.appUser!.id },
    data: { reportsOptIn: parsed.data.reportsOptIn },
    select: { reportsOptIn: true },
  });
  res.json(profile);
});

router.get("/posts/mine", requireIdentity, loadAppUser, async (req, res) => {
  const posts = await prisma.foodPost.findMany({
    where: {
      OR: [
        { authorId: req.appUser!.id },
        { delivery: { is: { volunteerId: req.appUser!.id } } },
        { delivery: { is: { organisation: { ownerId: req.appUser!.id } } } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  res.json(posts);
});

router.post("/posts", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = postSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid food post" });
  const user = req.appUser!;
  const input = parsed.data;
  for (const key of input.photoKeys) {
    if (!key.startsWith(`${user.id}/photos/`)) {
      return res.status(403).json({ error: "Photo does not belong to this account" });
    }
    const object = await inspectObject(key);
    if (!object.sizeBytes || object.sizeBytes > 5 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp"].includes(object.mimeType) || !object.sha256) {
      return res.status(400).json({ error: "Photo is missing, invalid, or oversized" });
    }
  }
  const consumeBy = new Date(input.consumeBy);
  const preparedAt = input.preparedAt ? new Date(input.preparedAt) : null;
  if (consumeBy <= new Date() || (preparedAt && preparedAt > consumeBy)) {
    return res.status(400).json({ error: "Choose a future consume-by time after preparation" });
  }

  const isDonation = input.kind === "DONATION";
  if (isDonation && !["DONOR", "ORGANISATION"].includes(user.role)) {
    return res.status(403).json({ error: "This account cannot publish donations" });
  }
  if (!isDonation && !["NGO", "ORGANISATION"].includes(user.role)) {
    return res.status(403).json({ error: "Only organisations can publish food requests" });
  }
  const organisation = user.organisation;
  if (!isDonation && (!organisation || !["VERIFIED", "LIMITED"].includes(organisation.verificationStatus))) {
    return res.status(403).json({ error: "Organisation verification is required to publish requests" });
  }
  if (user.role === "ORGANISATION" && isDonation && organisation?.verificationStatus !== "VERIFIED") {
    return res.status(403).json({ error: "Organisation verification is required to publish donations" });
  }
  if (organisation?.verificationStatus === "LIMITED" && organisation.dailyVolumeLimit != null &&
      input.quantity > organisation.dailyVolumeLimit) {
    return res.status(403).json({ error: "This post exceeds your current verified volume limit" });
  }

  const post = await prisma.foodPost.create({
    data: {
      kind: input.kind,
      authorId: user.id,
      donorId: isDonation ? user.id : null,
      donorOrganisationId: isDonation ? organisation?.id ?? null : null,
      requestOrganisationId: isDonation ? null : organisation!.id,
      title: input.title,
      description: input.description ?? null,
      foodType: input.foodType,
      quantity: input.quantity,
      quantityUnit: input.quantityUnit,
      photoKeys: input.photoKeys,
      diet: input.diet,
      packaging: input.packaging,
      preparedAt,
      consumeBy,
      latitude: input.latitude,
      longitude: input.longitude,
      pickupAddress: input.pickupAddress ?? null,
      safetyNotes: input.safetyNotes ?? null,
    },
  });

  if (isDonation) {
    await matchingQueue.add("match-donation", { foodPostId: post.id }, {
      jobId: `match:${post.id}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 1000,
    });
  }
  res.status(201).json(post);
});

router.post("/posts/:id/claim", requireIdentity, loadAppUser, async (req, res) => {
  const postId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!postId) return res.status(400).json({ error: "Donation id is required" });
  const user = req.appUser!;
  const organisation = user.organisation;
  if (!organisation || !["NGO", "ORGANISATION"].includes(user.role) ||
      organisation.verificationStatus !== "VERIFIED") {
    return res.status(403).json({ error: "Only verified organisations can claim food" });
  }
  const post = await prisma.foodPost.findUnique({ where: { id: postId } });
  if (!post || post.kind !== "DONATION") return res.status(404).json({ error: "Donation not found" });
  if (post.consumeBy <= new Date()) return res.status(410).json({ error: "This food has expired" });

  const delivery = await prisma.$transaction(async (tx) => {
    const changed = await tx.foodPost.updateMany({
      where: { id: post.id, status: { in: ["OPEN", "MATCHED"] }, consumeBy: { gt: new Date() } },
      data: { status: "CLAIMED" },
    });
    if (changed.count !== 1) return null;
    await tx.matchOffer.updateMany({
      where: { foodPostId: post.id, organisationId: { not: organisation.id }, status: "OFFERED" },
      data: { status: "CANCELLED" },
    });
    return tx.delivery.create({
      data: { foodPostId: post.id, organisationId: organisation.id, status: "ASSIGNING" },
    });
  });
  if (!delivery) return res.status(409).json({ error: "This donation is no longer available" });

  await deliveryQueue.add("assign-volunteer", { deliveryId: delivery.id }, {
    jobId: `assign:${delivery.id}`,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
  });
  res.status(201).json({ deliveryId: delivery.id, status: delivery.status });
});

router.get("/events", async (_req, res) => {
  const events = await prisma.communityEvent.findMany({
    where: { status: { in: ["PUBLISHED", "LIMITED"] }, startsAt: { gte: new Date() } },
    include: { organisation: { select: { displayName: true } } },
    orderBy: { startsAt: "asc" },
    take: 100,
  });
  res.json(events.map((event) => event.status === "LIMITED"
    ? {
      ...event,
      description: "Details are available to registered community members.",
      address: "Location shared with registered attendees",
      latitude: null,
      longitude: null,
    }
    : event));
});

router.post("/events", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = eventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid event" });
  const user = req.appUser!;
  if (!user.organisation || !["NGO", "ORGANISATION"].includes(user.role)) {
    return res.status(403).json({ error: "Only registered organisations can submit events" });
  }
  if (!["VERIFIED", "LIMITED"].includes(user.organisation.verificationStatus)) {
    return res.status(403).json({ error: "Organisation verification is required before event submission" });
  }
  const startsAt = new Date(parsed.data.startsAt);
  const endsAt = parsed.data.endsAt ? new Date(parsed.data.endsAt) : null;
  if (startsAt <= new Date() || (endsAt && endsAt <= startsAt)) {
    return res.status(400).json({ error: "Choose a future event time and a valid end time" });
  }
  const event = await prisma.communityEvent.create({
    data: {
      organisationId: user.organisation.id,
      ...parsed.data,
      startsAt,
      endsAt,
      status: "PENDING",
    },
  });
  await verificationQueue.add("verify-event", { eventId: event.id }, {
    jobId: `verify-event:${event.id}`,
    attempts: 4,
    backoff: { type: "exponential", delay: 5000 },
  });
  res.status(201).json(event);
});

router.get("/impact", async (_req, res) => {
  const [groups, ngosServed, settings] = await Promise.all([
    prisma.foodPost.groupBy({
      by: ["quantityUnit"],
      where: { kind: "DONATION", status: "DELIVERED" },
      _sum: { quantity: true },
      _count: { _all: true },
    }),
    prisma.delivery.findMany({
      where: { status: "DELIVERED" },
      distinct: ["organisationId"],
      select: { organisationId: true },
    }),
    prisma.systemSetting.findMany({
      where: { key: { in: ["impact.mealsPerKg", "impact.co2KgPerKg"] } },
      select: { key: true, value: true },
    }),
  ]);
  const quantityByUnit = Object.fromEntries(groups.map((group) => [
    group.quantityUnit,
    Number(group._sum.quantity || 0),
  ]));
  const mealsPerKg = Number(settings.find(({ key }) => key === "impact.mealsPerKg")?.value ?? 2);
  const co2KgPerKg = Number(settings.find(({ key }) => key === "impact.co2KgPerKg")?.value ?? 2.5);
  const kgDiverted = quantityByUnit.kg || 0;
  const mealsSaved = Math.round((quantityByUnit.meals || 0) +
    (quantityByUnit.portions || 0) + kgDiverted * mealsPerKg);
  res.json({
    estimated: true,
    mealsSaved,
    kgDiverted: Math.round(kgDiverted * 100) / 100,
    co2KgSaved: Math.round(kgDiverted * co2KgPerKg * 100) / 100,
    ngosServed: ngosServed.length,
    completedDonations: groups.reduce((sum, group) => sum + group._count._all, 0),
    quantitiesByUnit: quantityByUnit,
  });
});

router.get("/reports", requireIdentity, loadAppUser, async (req, res) => {
  const user = req.appUser!;
  if (user.role !== "ADMIN" && !user.reportsOptIn) {
    return res.status(403).json({ error: "Opt in to receive community impact reports" });
  }
  const reports = await prisma.impactReport.findMany({
    orderBy: { periodEnd: "desc" },
    take: 24,
  });
  res.json(reports);
});

router.use((_req, res) => res.status(404).json({ error: "Not found" }));
