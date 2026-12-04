import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";

export const moderationRouter = Router();

moderationRouter.post("/reports", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = z.object({
    entityType: z.enum(["USER", "FOOD_POST", "COMMUNITY_EVENT"]),
    entityId: z.string().uuid(),
    category: z.enum(["SCAM", "UNSAFE_FOOD", "NO_SHOW", "SPAM", "OTHER"]),
    details: z.string().trim().min(10).max(2000),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid report" });
  const reporter = req.appUser!;
  const recentCount = await prisma.abuseReport.count({
    where: { reporterId: reporter.id, createdAt: { gte: new Date(Date.now() - 60 * 60_000) } },
  });
  if (recentCount >= 5) return res.status(429).json({ error: "Report limit reached; try again later" });

  let targetUserId: string | null = null;
  if (parsed.data.entityType === "USER") {
    const target = await prisma.user.findUnique({ where: { id: parsed.data.entityId }, select: { id: true } });
    targetUserId = target?.id || null;
  } else if (parsed.data.entityType === "FOOD_POST") {
    const target = await prisma.foodPost.findUnique({ where: { id: parsed.data.entityId }, select: { authorId: true } });
    targetUserId = target?.authorId || null;
  } else {
    const target = await prisma.communityEvent.findUnique({
      where: { id: parsed.data.entityId },
      include: { organisation: { select: { ownerId: true } } },
    });
    targetUserId = target?.organisation.ownerId || null;
  }
  if (!targetUserId) return res.status(404).json({ error: "Report target not found" });
  if (targetUserId === reporter.id) return res.status(400).json({ error: "You cannot report your own account" });
  const duplicate = await prisma.abuseReport.findFirst({
    where: {
      reporterId: reporter.id,
      targetUserId,
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
    },
    select: { id: true },
  });
  if (duplicate) return res.status(409).json({ error: "You have already reported this item" });

  const report = await prisma.abuseReport.create({
    data: {
      reporterId: reporter.id,
      targetUserId,
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
      category: parsed.data.category,
      details: parsed.data.details,
    },
  });
  const independentReports = await prisma.abuseReport.findMany({
    where: { targetUserId, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) } },
    distinct: ["reporterId"],
    select: { reporterId: true },
  });
  const trustDelta = independentReports.length >= 5 ? -10 : -3;
  const decision = await prisma.$transaction(async (tx) => {
    const target = await tx.user.findUniqueOrThrow({ where: { id: targetUserId } });
    const trustScore = Math.max(0, target.trustScore + trustDelta);
    await tx.trustEvent.create({
      data: {
        userId: target.id,
        delta: trustScore - target.trustScore,
        reasonCode: "COMMUNITY_REPORT",
        evidence: { reportId: report.id, independentReports: independentReports.length },
      },
    });
    await tx.user.update({
      where: { id: target.id },
      data: {
        trustScore,
        trustUpdatedAt: new Date(),
        ...(independentReports.length >= 5 ? { status: "RESTRICTED" as const } : {}),
      },
    });
    const created = await tx.automationDecision.create({
      data: {
        module: "abuse-control",
        entityType: "USER",
        entityId: target.id,
        status: independentReports.length >= 5 ? "FLAGGED" : "COMPLETED",
        input: { reportCategory: parsed.data.category, independentReports: independentReports.length },
        output: { trustScore, restricted: independentReports.length >= 5 },
        reason: independentReports.length >= 5
          ? "Multiple independent reports reached the configured restriction threshold"
          : "Report recorded; account remains active pending further evidence",
        confidence: Math.min(0.99, independentReports.length * 0.15),
        policyVersion: "abuse-control-v1",
      },
    });
    if (independentReports.length >= 5) {
      await tx.exceptionQueueItem.create({
        data: {
          decisionId: created.id,
          flaggedWhy: "Account was temporarily restricted after five independent reports; review for appeal or reversal",
        },
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: reporter.id,
        action: "COMMUNITY_REPORT_CREATED",
        entityType: parsed.data.entityType,
        entityId: parsed.data.entityId,
        metadata: { reportId: report.id, decisionId: created.id },
      },
    });
    return created;
  });
  res.status(201).json({ id: report.id, status: "OPEN", decisionId: decision.id });
});

moderationRouter.post("/appeals", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = z.object({
    entityType: z.enum(["USER", "ORGANISATION", "COMMUNITY_EVENT"]),
    entityId: z.string().uuid(),
    reason: z.string().trim().min(10).max(2000),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid appeal" });
  const appeal = await prisma.appeal.create({
    data: {
      userId: req.appUser!.id,
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
      reason: parsed.data.reason,
    },
  });
  await prisma.auditLog.create({
    data: {
      actorId: req.appUser!.id,
      action: "APPEAL_SUBMITTED",
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
      metadata: { appealId: appeal.id },
    },
  });
  res.status(201).json({ id: appeal.id, status: appeal.status });
});
