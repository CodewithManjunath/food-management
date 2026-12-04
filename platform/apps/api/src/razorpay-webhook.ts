import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { prisma } from "./db.js";
import { config } from "./config.js";
import { verifyRazorpayWebhook } from "./payment-signature.js";

type RazorpayEvent = {
  event?: string;
  payload?: {
    payment?: { entity?: { id?: string; order_id?: string; amount?: number; currency?: string } };
    subscription?: { entity?: { id?: string } };
  };
};

export async function razorpayWebhook(req: Request, res: Response) {
  if (!config.RAZORPAY_WEBHOOK_SECRET || !Buffer.isBuffer(req.body)) {
    return res.status(503).json({ error: "Payment webhook is not configured" });
  }
  const rawBody = req.body as Buffer;
  const signature = req.header("x-razorpay-signature");
  if (!verifyRazorpayWebhook(rawBody, signature, config.RAZORPAY_WEBHOOK_SECRET)) {
    return res.status(401).json({ error: "Invalid webhook signature" });
  }
  const providerEventId = req.header("x-razorpay-event-id");
  if (!providerEventId || providerEventId.length > 150) {
    return res.status(400).json({ error: "Missing provider event id" });
  }
  let event: RazorpayEvent;
  try {
    event = JSON.parse(rawBody.toString("utf8")) as RazorpayEvent;
  } catch {
    return res.status(400).json({ error: "Invalid webhook body" });
  }
  const entity = event.payload?.payment?.entity;
  if (!event.event || !entity) return res.status(400).json({ error: "Unsupported webhook payload" });

  try {
    await prisma.$transaction(async (tx) => {
      let contribution = entity.order_id
        ? await tx.contribution.findUnique({ where: { razorpayOrderId: entity.order_id } })
        : null;
      if (!contribution && event.event === "subscription.charged" &&
          event.payload?.subscription?.entity?.id && entity.id) {
        const recurring = await tx.recurringContribution.findUnique({
          where: { razorpaySubscriptionId: event.payload.subscription.entity.id },
        });
        if (recurring && entity.amount === Number(recurring.amountPaise) && entity.currency === "INR") {
          contribution = await tx.contribution.create({
            data: {
              contributorId: recurring.contributorId,
              recipientId: recurring.recipientId,
              generalPool: recurring.generalPool,
              amountPaise: BigInt(entity.amount),
              currency: "INR",
              status: "CREATED",
              razorpayPaymentId: entity.id,
              recurringContributionId: recurring.id,
              recurringPlanId: recurring.razorpaySubscriptionId,
              idempotencyKey: `subscription:${entity.id}`,
              payoutStatus: recurring.recipientId ? "PENDING" : "NOT_REQUIRED",
            },
          });
        }
      }
      const storedPayload = {
        paymentId: entity.id || null,
        orderId: entity.order_id || null,
        amount: entity.amount ?? null,
        currency: entity.currency || null,
      };
      await tx.paymentWebhookEvent.create({
        data: {
          providerEventId,
          contributionId: contribution?.id || null,
          eventType: event.event!,
          payload: storedPayload,
          signatureVerified: true,
        },
      });

      if (!contribution) {
        const decision = await tx.automationDecision.create({
          data: {
            module: "payment-webhook",
            entityType: "PAYMENT_EVENT",
            entityId: providerEventId,
            status: "FLAGGED",
            input: storedPayload,
            output: { event: event.event },
            reason: "Signed payment event did not match a platform order",
            policyVersion: "payments-v1",
          },
        });
        await tx.exceptionQueueItem.create({
          data: { decisionId: decision.id, flaggedWhy: "Unknown payment order in verified Razorpay event" },
        });
        return;
      }

      if (event.event === "payment.captured" || event.event === "subscription.charged") {
        if (entity.amount !== Number(contribution.amountPaise) || entity.currency !== "INR" || !entity.id) {
          const decision = await tx.automationDecision.create({
            data: {
              module: "payment-reconciliation",
              entityType: "CONTRIBUTION",
              entityId: contribution.id,
              status: "FLAGGED",
              input: { expectedAmountPaise: Number(contribution.amountPaise), ...storedPayload },
              output: { event: event.event },
              reason: "Captured amount or currency does not match the recorded contribution",
              policyVersion: "payments-v1",
            },
          });
          await tx.exceptionQueueItem.create({
            data: { decisionId: decision.id, flaggedWhy: "Payment amount/currency mismatch; contribution left unpaid" },
          });
          return;
        }
        const receiptNumber = `GF-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
        const update = await tx.contribution.updateMany({
          where: { id: contribution.id, status: { in: ["CREATED", "AUTHORIZED"] } },
          data: {
            status: "PAID",
            razorpayPaymentId: entity.id,
            receiptNumber,
          },
        });
        if (update.count) {
          await tx.notification.create({
            data: {
              userId: contribution.contributorId,
              channel: "IN_APP",
              templateKey: "contribution_receipt",
              payload: { contributionId: contribution.id, receiptNumber },
              dedupeKey: `receipt:${contribution.id}`,
            },
          });
          await tx.notification.create({
            data: {
              userId: contribution.contributorId,
              channel: "EMAIL",
              templateKey: "contribution_receipt",
              payload: { contributionId: contribution.id, receiptNumber },
              dedupeKey: `receipt-email:${contribution.id}`,
            },
          });
          await tx.auditLog.create({
            data: {
              action: "CONTRIBUTION_CAPTURED",
              entityType: "CONTRIBUTION",
              entityId: contribution.id,
              requestId: providerEventId,
              metadata: { paymentId: entity.id, receiptNumber },
            },
          });
        }
      } else if (event.event === "payment.failed") {
        await tx.contribution.updateMany({
          where: { id: contribution.id, status: { in: ["CREATED", "AUTHORIZED"] } },
          data: { status: "FAILED" },
        });
      } else if (event.event === "refund.created" || event.event === "payment.refunded") {
        await tx.contribution.updateMany({
          where: { id: contribution.id, status: "PAID" },
          data: { status: "REFUNDED" },
        });
      }
      await tx.paymentWebhookEvent.update({
        where: { providerEventId },
        data: { processedAt: new Date() },
      });
    });
    return res.json({ received: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return res.json({ received: true, duplicate: true });
    }
    throw error;
  }
}
