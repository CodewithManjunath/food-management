import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";

export const notificationRouter = Router();

notificationRouter.post("/notifications/push-subscriptions", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = z.object({ token: z.string().trim().min(30).max(500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid push token is required" });
  const subscription = await prisma.pushSubscription.upsert({
    where: { token: parsed.data.token },
    update: { userId: req.appUser!.id, lastSeenAt: new Date() },
    create: { userId: req.appUser!.id, token: parsed.data.token },
  });
  res.status(201).json({ id: subscription.id });
});

notificationRouter.delete("/notifications/push-subscriptions/:id", requireIdentity, loadAppUser, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(400).json({ error: "Subscription id is required" });
  await prisma.pushSubscription.deleteMany({ where: { id, userId: req.appUser!.id } });
  res.json({ ok: true });
});

notificationRouter.get("/notifications", requireIdentity, loadAppUser, async (req, res) => {
  const items = await prisma.notification.findMany({
    where: { userId: req.appUser!.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, channel: true, status: true, templateKey: true, payload: true, sentAt: true, createdAt: true },
  });
  res.json(items);
});
