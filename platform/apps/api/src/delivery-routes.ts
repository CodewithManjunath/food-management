import { randomInt, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { deliveryQueue } from "./queues.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";

export const deliveryRouter = Router();

const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

deliveryRouter.post("/me/location", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = locationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid latitude and longitude are required" });
  const user = req.appUser!;
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { latitude: parsed.data.latitude, longitude: parsed.data.longitude },
    });
    if (user.organisation) {
      await tx.organisation.update({
        where: { id: user.organisation.id },
        data: { latitude: parsed.data.latitude, longitude: parsed.data.longitude },
      });
    }
  });
  res.json({ ok: true });
});

deliveryRouter.post("/volunteers/availability", requireIdentity, loadAppUser, async (req, res) => {
  const user = req.appUser!;
  if (user.role !== "VOLUNTEER") return res.status(403).json({ error: "Volunteer account required" });
  const available = z.boolean().safeParse(req.body?.available);
  if (!available.success) return res.status(400).json({ error: "Availability must be true or false" });
  if (available.data && (user.latitude == null || user.longitude == null)) {
    return res.status(400).json({ error: "Set your location before becoming available" });
  }
  const update = await prisma.user.update({
    where: { id: user.id },
    data: { isAvailable: available.data },
    select: { isAvailable: true },
  });
  res.json(update);
});

deliveryRouter.post("/deliveries/:id/accept", requireIdentity, loadAppUser, async (req, res) => {
  const user = req.appUser!;
  if (user.role !== "VOLUNTEER") return res.status(403).json({ error: "Volunteer account required" });
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(400).json({ error: "Delivery id is required" });
  const delivery = await prisma.delivery.updateMany({
    where: { id, volunteerId: user.id, status: "ASSIGNED", acceptDeadline: { gt: new Date() } },
    data: { status: "ACCEPTED", acceptedAt: new Date(), acceptDeadline: null },
  });
  if (!delivery.count) return res.status(409).json({ error: "Assignment expired or is no longer available" });
  await prisma.user.update({ where: { id: user.id }, data: { isAvailable: false } });
  res.json({ ok: true, status: "ACCEPTED" });
});

function hashOtp(code: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(code, salt, 32).toString("hex")}`;
}

function verifyOtp(code: string, stored: string | null) {
  if (!stored) return false;
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex || !/^[a-f0-9]{32}$/.test(saltHex) || !/^[a-f0-9]{64}$/.test(hashHex)) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(code, Buffer.from(saltHex, "hex"), 32);
  return timingSafeEqual(expected, actual);
}

deliveryRouter.post("/deliveries/:id/otp", requireIdentity, loadAppUser, async (req, res) => {
  const user = req.appUser!;
  const stage = z.enum(["PICKUP", "DROPOFF"]).safeParse(req.body?.stage);
  if (!stage.success) return res.status(400).json({ error: "Choose PICKUP or DROPOFF" });
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(400).json({ error: "Delivery id is required" });
  const delivery = await prisma.delivery.findUnique({
    where: { id },
    include: { foodPost: true, organisation: true },
  });
  if (!delivery || !["ACCEPTED", "PICKED_UP"].includes(delivery.status)) {
    return res.status(404).json({ error: "Active delivery not found" });
  }
  const allowed = stage.data === "PICKUP"
    ? delivery.foodPost.donorId === user.id
    : delivery.organisation.ownerId === user.id;
  if (!allowed) return res.status(403).json({ error: "Only the handoff recipient can view this OTP" });
  if (stage.data === "DROPOFF" && delivery.status !== "PICKED_UP") {
    return res.status(409).json({ error: "Drop-off OTP is available after pickup" });
  }
  const code = String(randomInt(100000, 1_000_000));
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  await prisma.delivery.update({
    where: { id },
    data: stage.data === "PICKUP"
      ? { pickupOtpHash: hashOtp(code), pickupOtpExpiresAt: expiresAt, pickupOtpAttempts: 0 }
      : { dropoffOtpHash: hashOtp(code), dropoffOtpExpiresAt: expiresAt, dropoffOtpAttempts: 0 },
  });
  res.json({ code, expiresInMinutes: 10 });
});

deliveryRouter.post("/deliveries/:id/verify-otp", requireIdentity, loadAppUser, async (req, res) => {
  const user = req.appUser!;
  if (user.role !== "VOLUNTEER") return res.status(403).json({ error: "Volunteer account required" });
  const input = z.object({ stage: z.enum(["PICKUP", "DROPOFF"]), code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "A handoff stage and six-digit OTP are required" });
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(400).json({ error: "Delivery id is required" });
  const delivery = await prisma.delivery.findUnique({ where: { id }, include: { foodPost: true } });
  if (!delivery || delivery.volunteerId !== user.id) return res.status(404).json({ error: "Delivery not found" });
  if (delivery.foodPost.consumeBy <= new Date()) {
    return res.status(410).json({ error: "The food safety window has passed; handoff is blocked" });
  }

  if (input.data.stage === "PICKUP") {
    if (delivery.status !== "ACCEPTED" || !delivery.pickupOtpExpiresAt ||
        delivery.pickupOtpExpiresAt <= new Date() || !delivery.pickupOtpHash) {
      return res.status(400).json({ error: "Pickup code is invalid or expired" });
    }
    if (delivery.pickupOtpAttempts >= 5) return res.status(429).json({ error: "Too many incorrect codes" });
    if (!verifyOtp(input.data.code, delivery.pickupOtpHash)) {
      await prisma.delivery.update({ where: { id }, data: { pickupOtpAttempts: { increment: 1 } } });
      return res.status(400).json({ error: "Pickup code is invalid or expired" });
    }
    await prisma.$transaction([
      prisma.delivery.updateMany({ where: { id, status: "ACCEPTED" }, data: { status: "PICKED_UP", pickedUpAt: new Date(), pickupOtpHash: null, pickupOtpExpiresAt: null, pickupOtpAttempts: 0 } }),
      prisma.foodPost.updateMany({ where: { id: delivery.foodPostId, status: "CLAIMED" }, data: { status: "PICKED_UP" } }),
    ]);
    return res.json({ ok: true, status: "PICKED_UP" });
  }

  if (delivery.status !== "PICKED_UP" || !delivery.dropoffOtpExpiresAt ||
      delivery.dropoffOtpExpiresAt <= new Date() || !delivery.dropoffOtpHash) {
    return res.status(400).json({ error: "Drop-off code is invalid or expired" });
  }
  if (delivery.dropoffOtpAttempts >= 5) return res.status(429).json({ error: "Too many incorrect codes" });
  if (!verifyOtp(input.data.code, delivery.dropoffOtpHash)) {
    await prisma.delivery.update({ where: { id }, data: { dropoffOtpAttempts: { increment: 1 } } });
    return res.status(400).json({ error: "Drop-off code is invalid or expired" });
  }
  await prisma.$transaction([
    prisma.delivery.updateMany({ where: { id, status: "PICKED_UP" }, data: { status: "DELIVERED", deliveredAt: new Date(), dropoffOtpHash: null, dropoffOtpExpiresAt: null, dropoffOtpAttempts: 0 } }),
    prisma.foodPost.updateMany({ where: { id: delivery.foodPostId, status: "PICKED_UP" }, data: { status: "DELIVERED" } }),
    prisma.user.update({ where: { id: user.id }, data: { isAvailable: true } }),
  ]);
  res.json({ ok: true, status: "DELIVERED" });
});

deliveryRouter.post("/deliveries/:id/cancel", requireIdentity, loadAppUser, async (req, res) => {
  const user = req.appUser!;
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(400).json({ error: "Delivery id is required" });
  const delivery = await prisma.delivery.findUnique({ where: { id }, include: { foodPost: true } });
  if (!delivery || delivery.volunteerId !== user.id || delivery.status !== "ACCEPTED") {
    return res.status(404).json({ error: "Active assignment not found" });
  }
  await prisma.delivery.update({
    where: { id },
    data: { status: "ASSIGNING", volunteerId: null, acceptedAt: null, acceptDeadline: null },
  });
  await prisma.user.update({ where: { id: user.id }, data: { isAvailable: true } });
  await deliveryQueue.add("assign-volunteer", { deliveryId: id }, {
    jobId: `reassign-cancelled:${id}:${Date.now()}`,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
  });
  res.json({ ok: true, status: "ASSIGNING" });
});
