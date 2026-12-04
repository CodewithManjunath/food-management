import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";

export const adminRouter = Router();
adminRouter.use(requireIdentity, loadAppUser);
adminRouter.use((req, res, next) => {
  if (req.appUser?.role !== "ADMIN") return res.status(403).json({ error: "Admin access required" });
  return next();
});

adminRouter.get("/exceptions", async (_req, res) => {
  const items = await prisma.exceptionQueueItem.findMany({
    where: { status: { in: ["OPEN", "IN_REVIEW"] } },
    include: { decision: true },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  res.json(items);
});

adminRouter.get("/settings", async (_req, res) => {
  const settings = await prisma.systemSetting.findMany({ orderBy: { key: "asc" } });
  res.json(settings);
});

adminRouter.put("/settings/:key", async (req, res) => {
  const limits: Record<string, { min: number; max: number }> = {
    "matching.radiusKm": { min: 1, max: 100 },
    "matching.responseTimeoutMinutes": { min: 1, max: 60 },
    "verification.autoApproveThreshold": { min: 0.5, max: 1 },
    "verification.restrictedThreshold": { min: 0, max: 0.8499 },
    "verification.limitedVolume": { min: 1, max: 10000 },
    "dispatch.radiusKm": { min: 1, max: 100 },
    "dispatch.acceptTimeoutMinutes": { min: 1, max: 30 },
  };
  const key = Array.isArray(req.params.key) ? req.params.key[0] : req.params.key;
  const limit = key ? limits[key] : undefined;
  const value = z.number().safeParse(req.body?.value);
  if (!limit || !value.success || value.data < limit.min || value.data > limit.max) {
    return res.status(400).json({ error: "Setting key or value is invalid" });
  }
  if (key === "verification.autoApproveThreshold") {
    const restricted = await prisma.systemSetting.findUnique({ where: { key: "verification.restrictedThreshold" } });
    if (restricted && typeof restricted.value === "number" && value.data <= restricted.value) {
      return res.status(400).json({ error: "Auto-approve threshold must be higher than restricted threshold" });
    }
  }
  if (key === "verification.restrictedThreshold") {
    const automatic = await prisma.systemSetting.findUnique({ where: { key: "verification.autoApproveThreshold" } });
    if (automatic && typeof automatic.value === "number" && value.data >= automatic.value) {
      return res.status(400).json({ error: "Restricted threshold must be lower than auto-approve threshold" });
    }
  }
  const actor = req.appUser!;
  const setting = await prisma.$transaction(async (tx) => {
    const updated = await tx.systemSetting.upsert({
      where: { key },
      update: { value: value.data, updatedBy: actor.id, description: key },
      create: { key, value: value.data, updatedBy: actor.id, description: key },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "SYSTEM_SETTING_UPDATED",
        entityType: "SYSTEM_SETTING",
        entityId: key,
        metadata: { value: value.data },
      },
    });
    return updated;
  });
  res.json(setting);
});

adminRouter.post("/exceptions/:id/resolve", async (req, res) => {
  const input = z.object({
    outcome: z.enum(["APPROVE", "REJECT", "DISMISS"]),
    reason: z.string().trim().min(8).max(2000),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: input.error.issues[0]?.message || "Invalid resolution" });
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(400).json({ error: "Exception id is required" });

  const actor = req.appUser!;
  const item = await prisma.exceptionQueueItem.findUnique({
    where: { id },
    include: { decision: true },
  });
  if (!item || !["OPEN", "IN_REVIEW"].includes(item.status)) {
    return res.status(404).json({ error: "Open exception not found" });
  }

  await prisma.$transaction(async (tx) => {
    const outcome = input.data.outcome;
    const decision = item.decision;
    if (outcome !== "DISMISS") {
      if (decision.entityType === "ORGANISATION") {
        const verificationStatus = outcome === "APPROVE" ? "VERIFIED" : "REJECTED";
        const org = await tx.organisation.findUnique({ where: { id: decision.entityId } });
        if (!org) throw Object.assign(new Error("Organisation no longer exists"), { status: 409 });
        await tx.organisation.update({
          where: { id: org.id },
          data: {
            verificationStatus,
            payoutEligible: verificationStatus === "VERIFIED" && org.razorpayAccountId !== null,
            trustTier: verificationStatus === "VERIFIED" ? Math.max(org.trustTier, 1) : 0,
          },
        });
      } else if (decision.entityType === "COMMUNITY_EVENT") {
        await tx.communityEvent.update({
          where: { id: decision.entityId },
          data: { status: outcome === "APPROVE" ? "PUBLISHED" : "REJECTED" },
        });
      } else if (decision.entityType === "USER") {
        await tx.user.update({
          where: { id: decision.entityId },
          data: { status: outcome === "APPROVE" ? "ACTIVE" : "RESTRICTED" },
        });
      } else {
        throw Object.assign(new Error("This exception type cannot be changed through this queue"), { status: 409 });
      }
      await tx.decisionReversal.create({
        data: { decisionId: decision.id, actorId: actor.id, reason: input.data.reason },
      });
    }

    await tx.exceptionQueueItem.update({
      where: { id },
      data: {
        status: outcome === "DISMISS" ? "DISMISSED" : "RESOLVED",
        resolution: `${outcome}: ${input.data.reason}`,
        resolvedById: actor.id,
        resolvedAt: new Date(),
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `EXCEPTION_${outcome}`,
        entityType: decision.entityType,
        entityId: decision.entityId,
        requestId: String(req.headers["x-request-id"] || ""),
        metadata: { exceptionId: id, decisionId: decision.id, reason: input.data.reason },
      },
    });
  });
  res.json({ ok: true, status: input.data.outcome === "DISMISS" ? "DISMISSED" : "RESOLVED" });
});
