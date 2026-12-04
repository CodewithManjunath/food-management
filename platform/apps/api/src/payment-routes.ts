import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";

export const paymentRouter = Router();
paymentRouter.use(requireIdentity, loadAppUser);

function razorpayAuth() {
  if (!config.RAZORPAY_KEY_ID || !config.RAZORPAY_KEY_SECRET) {
    throw Object.assign(new Error("Payments are not configured"), { status: 503 });
  }
  return `Basic ${Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString("base64")}`;
}

async function razorpayPost(path: string, body: unknown) {
  const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
    method: "POST",
    headers: { Authorization: razorpayAuth(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    throw Object.assign(new Error("Payment provider could not create the payment request"), { status: 502 });
  }
  return result;
}

paymentRouter.post("/orders", async (req, res) => {
  const bodySchema = z.object({
    amountPaise: z.number().int().min(1000).max(10_000_000),
    recipientId: z.string().uuid().optional(),
    generalPool: z.boolean().default(false),
  });
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid contribution" });
  const key = req.header("Idempotency-Key");
  if (!key || key.length < 8 || key.length > 200) {
    return res.status(400).json({ error: "A valid Idempotency-Key header is required" });
  }
  if (Boolean(parsed.data.recipientId) === parsed.data.generalPool) {
    return res.status(400).json({ error: "Choose exactly one verified NGO or the general pool" });
  }
  const user = req.appUser!;
  let recipientId: string | null = null;
  if (parsed.data.recipientId) {
    const recipient = await prisma.organisation.findUnique({ where: { id: parsed.data.recipientId } });
    if (!recipient || recipient.type !== "NGO" || recipient.verificationStatus !== "VERIFIED" ||
        !recipient.payoutEligible || !recipient.razorpayAccountId) {
      return res.status(409).json({ error: "This NGO is not yet verified and enabled to receive payouts" });
    }
    recipientId = recipient.id;
  }

  const existing = await prisma.contribution.findUnique({ where: { idempotencyKey: key } });
  if (existing) {
    if (existing.contributorId !== user.id || Number(existing.amountPaise) !== parsed.data.amountPaise ||
        existing.recipientId !== recipientId || existing.generalPool !== parsed.data.generalPool) {
      return res.status(409).json({ error: "Idempotency key was already used for a different request" });
    }
    if (!existing.razorpayOrderId) return res.status(409).json({ error: "Payment order creation is still processing" });
    return res.json({
      contributionId: existing.id,
      orderId: existing.razorpayOrderId,
      amountPaise: Number(existing.amountPaise),
      keyId: config.RAZORPAY_KEY_ID,
    });
  }

  let contribution;
  try {
    contribution = await prisma.contribution.create({
      data: {
        contributorId: user.id,
        recipientId,
        generalPool: parsed.data.generalPool,
        amountPaise: BigInt(parsed.data.amountPaise),
        currency: "INR",
        idempotencyKey: key,
        payoutStatus: recipientId ? "PENDING" : "NOT_REQUIRED",
      },
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return res.status(409).json({ error: "Payment order creation is already in progress" });
    }
    throw error;
  }

  try {
    const order = await razorpayPost("orders", {
      amount: parsed.data.amountPaise,
      currency: "INR",
      receipt: `gf_${contribution.id.replaceAll("-", "").slice(0, 24)}`,
      notes: { contribution_id: contribution.id },
    });
    if (typeof order.id !== "string") throw new Error("Payment provider response was invalid");
    await prisma.contribution.update({
      where: { id: contribution.id },
      data: { razorpayOrderId: order.id },
    });
    res.status(201).json({
      contributionId: contribution.id,
      orderId: order.id,
      amountPaise: parsed.data.amountPaise,
      currency: "INR",
      keyId: config.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    await prisma.contribution.update({
      where: { id: contribution.id },
      data: { status: "FAILED" },
    });
    throw error;
  }
});

paymentRouter.post("/recurring", async (req, res) => {
  const parsed = z.object({
    amountPaise: z.number().int().min(1000).max(10_000_000),
    interval: z.enum(["weekly", "monthly"]),
    recipientId: z.string().uuid().optional(),
    generalPool: z.boolean().default(false),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid recurring contribution" });
  if (Boolean(parsed.data.recipientId) === parsed.data.generalPool) {
    return res.status(400).json({ error: "Choose exactly one verified NGO or the general pool" });
  }
  const key = req.header("Idempotency-Key");
  if (!key || key.length < 8 || key.length > 200) {
    return res.status(400).json({ error: "A valid Idempotency-Key header is required" });
  }
  let recipientId: string | null = null;
  if (parsed.data.recipientId) {
    const recipient = await prisma.organisation.findUnique({ where: { id: parsed.data.recipientId } });
    if (!recipient || recipient.type !== "NGO" || recipient.verificationStatus !== "VERIFIED" ||
        !recipient.payoutEligible || !recipient.razorpayAccountId) {
      return res.status(409).json({ error: "This NGO is not yet verified and enabled to receive payouts" });
    }
    recipientId = recipient.id;
  }
  const user = req.appUser!;
  const existing = await prisma.recurringContribution.findUnique({ where: { idempotencyKey: key } });
  if (existing) {
    if (existing.contributorId !== user.id || Number(existing.amountPaise) !== parsed.data.amountPaise ||
        existing.recipientId !== recipientId || existing.generalPool !== parsed.data.generalPool ||
        existing.interval !== parsed.data.interval) {
      return res.status(409).json({ error: "Idempotency key was already used for a different request" });
    }
    if (existing.subscriptionUrl) return res.json({ id: existing.id, subscriptionUrl: existing.subscriptionUrl });
    return res.status(409).json({ error: "Recurring setup is already processing or has failed" });
  }
  let record;
  try {
    record = await prisma.recurringContribution.create({
      data: {
        contributorId: user.id,
        recipientId,
        generalPool: parsed.data.generalPool,
        amountPaise: BigInt(parsed.data.amountPaise),
        idempotencyKey: key,
        interval: parsed.data.interval,
      },
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return res.status(409).json({ error: "Recurring setup is already in progress" });
    }
    throw error;
  }
  try {
    const plan = await razorpayPost("plans", {
      period: parsed.data.interval,
      interval: 1,
      item: { name: `GoodFood ${parsed.data.interval} contribution`, amount: parsed.data.amountPaise, currency: "INR" },
    });
    if (typeof plan.id !== "string") throw new Error("Payment provider returned an invalid plan");
    await prisma.recurringContribution.update({
      where: { id: record.id },
      data: { razorpayPlanId: plan.id },
    });
    const subscription = await razorpayPost("subscriptions", {
      plan_id: plan.id,
      total_count: 120,
      customer_notify: 1,
      notes: { recurring_contribution_id: record.id },
    });
    if (typeof subscription.id !== "string" || typeof subscription.short_url !== "string") {
      throw new Error("Payment provider returned an invalid subscription");
    }
    await prisma.recurringContribution.update({
      where: { id: record.id },
      data: {
        razorpaySubscriptionId: subscription.id,
        subscriptionUrl: subscription.short_url,
        status: "ACTIVE",
      },
    });
    res.status(201).json({ id: record.id, subscriptionUrl: subscription.short_url });
  } catch (error) {
    await prisma.recurringContribution.update({ where: { id: record.id }, data: { status: "FAILED" } });
    throw error;
  }
});

paymentRouter.get("/mine", async (req, res) => {
  const gifts = await prisma.contribution.findMany({
    where: { contributorId: req.appUser!.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true, amountPaise: true, currency: true, status: true,
      receiptNumber: true, createdAt: true, recipient: { select: { displayName: true } },
    },
  });
  res.json(gifts.map((gift) => ({ ...gift, amountPaise: Number(gift.amountPaise) })));
});

paymentRouter.get("/:id/receipt", async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(400).json({ error: "Contribution id is required" });
  const contribution = await prisma.contribution.findFirst({
    where: { id, contributorId: req.appUser!.id, status: "PAID" },
    include: { recipient: true, contributor: { select: { name: true, email: true } } },
  });
  if (!contribution) return res.status(404).json({ error: "Paid contribution receipt not found" });
  res.json({
    receiptNumber: contribution.receiptNumber,
    date: contribution.createdAt,
    contributor: contribution.contributor,
    amountPaise: Number(contribution.amountPaise),
    currency: contribution.currency,
    recipient: contribution.recipient?.displayName || "GoodFood General Pool",
    section80GEligible: contribution.recipient?.has80GApproval ?? false,
    taxNote: contribution.recipient?.has80GApproval
      ? "Eligibility depends on applicable tax rules and the recipient's valid 80G registration."
      : "This receipt does not represent an 80G tax-deductible donation.",
  });
});
