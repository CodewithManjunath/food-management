import { randomUUID } from "node:crypto";
import { Queue, type Job } from "bullmq";
import { prisma } from "./db.js";
import { redis } from "./redis.js";

type RazorpayPayment = {
  id: string;
  order_id?: string;
  status: string;
  amount: number;
  currency: string;
};

function razorpayAuth() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !secret) throw new Error("Razorpay API credentials are not configured");
  return `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`;
}

async function raisePaymentException(entityType: string, entityId: string, reason: string, input: unknown) {
  const existing = await prisma.exceptionQueueItem.findFirst({
    where: {
      status: { in: ["OPEN", "IN_REVIEW"] },
      decision: { module: "payment-reconciliation", entityType, entityId },
    },
    select: { id: true },
  });
  if (existing) return;
  const decision = await prisma.automationDecision.create({
    data: {
      module: "payment-reconciliation",
      entityType,
      entityId,
      status: "FLAGGED",
      input: input as object,
      output: {},
      reason,
      policyVersion: "payments-v1",
    },
  });
  await prisma.$transaction([
    prisma.exceptionQueueItem.create({ data: { decisionId: decision.id, flaggedWhy: reason } }),
    prisma.auditLog.create({
      data: {
        action: "PAYMENT_RECONCILIATION_EXCEPTION",
        entityType,
        entityId,
        metadata: { decisionId: decision.id, reason },
      },
    }),
  ]);
}

async function dispatchPayouts() {
  const pending = await prisma.contribution.findMany({
    where: { status: "PAID", recipientId: { not: null }, payoutStatus: "PENDING" },
    select: { id: true },
    take: 100,
  });
  for (const contribution of pending) {
    await paymentsQueue.add("payout-transfer", { contributionId: contribution.id }, {
      jobId: `payout:${contribution.id}`,
      attempts: 1,
      removeOnComplete: 1000,
    });
  }
}

async function transferContribution(contributionId: string) {
  const contribution = await prisma.contribution.findUnique({
    where: { id: contributionId },
    include: { recipient: true },
  });
  if (!contribution || contribution.status !== "PAID" || !contribution.recipientId ||
      contribution.payoutStatus === "SENT" || contribution.routeTransferId) return;
  const organisation = contribution.recipient;
  if (!organisation || organisation.type !== "NGO" || organisation.verificationStatus !== "VERIFIED" ||
      !organisation.payoutEligible || !organisation.razorpayAccountId || !contribution.razorpayPaymentId) {
    await prisma.contribution.update({
      where: { id: contribution.id },
      data: { payoutStatus: "RECONCILIATION_REQUIRED", payoutFailureReason: "Recipient is not eligible for Route payout" },
    });
    await raisePaymentException(
      "CONTRIBUTION",
      contribution.id,
      "Captured contribution is not eligible for automated payout",
      { recipientId: contribution.recipientId },
    );
    return;
  }

  const claim = await prisma.contribution.updateMany({
    where: { id: contribution.id, payoutStatus: "PENDING", routeTransferId: null },
    data: { payoutStatus: "PROCESSING" },
  });
  if (!claim.count) return;

  try {
    const response = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(contribution.razorpayPaymentId)}/transfers`,
      {
        method: "POST",
        headers: { Authorization: razorpayAuth(), "Content-Type": "application/json" },
        body: JSON.stringify({
          transfers: [{
            account: organisation.razorpayAccountId,
            amount: Number(contribution.amountPaise),
            currency: "INR",
            notes: { contribution_id: contribution.id, beneficiary: organisation.id },
          }],
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const result = await response.json() as { items?: Array<{ id?: string }> };
    const transferId = result.items?.[0]?.id;
    if (!response.ok || !transferId) {
      throw new Error(`Razorpay Route returned HTTP ${response.status} without a transfer id`);
    }
    await prisma.$transaction([
      prisma.contribution.update({
        where: { id: contribution.id },
        data: {
          routeTransferId: transferId,
          payoutStatus: "SENT",
          payoutTransferredAt: new Date(),
          payoutFailureReason: null,
        },
      }),
      prisma.auditLog.create({
        data: {
          action: "NGO_ROUTE_TRANSFER_CREATED",
          entityType: "CONTRIBUTION",
          entityId: contribution.id,
          metadata: { transferId, organisationId: organisation.id, amountPaise: Number(contribution.amountPaise) },
        },
      }),
    ]);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Route transfer result is unknown";
    await prisma.contribution.update({
      where: { id: contribution.id },
      data: { payoutStatus: "RECONCILIATION_REQUIRED", payoutFailureReason: reason.slice(0, 500) },
    });
    await raisePaymentException(
      "CONTRIBUTION",
      contribution.id,
      "Route payout outcome is ambiguous; automatic retry is blocked to prevent duplicate transfer",
      { paymentId: contribution.razorpayPaymentId, recipientId: organisation.id },
    );
  }
}

async function reconcilePayments() {
  const from = Math.floor((Date.now() - 48 * 60 * 60_000) / 1000);
  const to = Math.floor(Date.now() / 1000);
  let skip = 0;
  const seen = new Set<string>();
  while (skip < 1000) {
    const url = new URL("https://api.razorpay.com/v1/payments");
    url.searchParams.set("from", String(from));
    url.searchParams.set("to", String(to));
    url.searchParams.set("count", "100");
    url.searchParams.set("skip", String(skip));
    const response = await fetch(url, {
      headers: { Authorization: razorpayAuth() },
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json() as { items?: RazorpayPayment[] };
    if (!response.ok || !Array.isArray(result.items)) {
      throw new Error(`Razorpay reconciliation failed with HTTP ${response.status}`);
    }
    for (const payment of result.items) {
      seen.add(payment.id);
      if (!payment.order_id) continue;
      const contribution = await prisma.contribution.findUnique({
        where: { razorpayOrderId: payment.order_id },
      });
      if (!contribution) {
        await raisePaymentException(
          "PAYMENT",
          payment.id,
          "Provider payment is not linked to a GoodFood contribution",
          { paymentId: payment.id, orderId: payment.order_id, amount: payment.amount, status: payment.status },
        );
        continue;
      }
      if (payment.amount !== Number(contribution.amountPaise) || payment.currency !== contribution.currency) {
        await raisePaymentException(
          "CONTRIBUTION",
          contribution.id,
          "Provider payment amount or currency does not match the platform record",
          { paymentId: payment.id, expectedPaise: Number(contribution.amountPaise), actualPaise: payment.amount, currency: payment.currency },
        );
        continue;
      }
      if (payment.status === "captured" && contribution.status !== "PAID") {
        const receiptNumber = `GF-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
        const changed = await prisma.contribution.updateMany({
          where: { id: contribution.id, status: { in: ["CREATED", "AUTHORIZED"] } },
          data: {
            status: "PAID",
            razorpayPaymentId: payment.id,
            receiptNumber,
            payoutStatus: contribution.recipientId ? "PENDING" : "NOT_REQUIRED",
          },
        });
        if (changed.count) {
          await prisma.$transaction([
            prisma.notification.create({
              data: {
                userId: contribution.contributorId,
                channel: "IN_APP",
                templateKey: "contribution_receipt",
                payload: { contributionId: contribution.id, receiptNumber },
                dedupeKey: `receipt:${contribution.id}`,
              },
            }),
            prisma.auditLog.create({
              data: {
                action: "PAYMENT_RECONCILED_CAPTURED",
                entityType: "CONTRIBUTION",
                entityId: contribution.id,
                metadata: { paymentId: payment.id, receiptNumber },
              },
            }),
          ]);
        }
      } else if (contribution.status === "PAID" && payment.status !== "captured") {
        await raisePaymentException(
          "CONTRIBUTION",
          contribution.id,
          "Provider state differs from the locally recorded paid status",
          { paymentId: payment.id, providerStatus: payment.status, localStatus: contribution.status },
        );
      }
    }
    if (result.items.length < 100) break;
    skip += result.items.length;
  }

  const stuck = await prisma.contribution.findMany({
    where: { payoutStatus: "PROCESSING", updatedAt: { lt: new Date(Date.now() - 30 * 60_000) } },
    select: { id: true, razorpayPaymentId: true },
  });
  for (const contribution of stuck) {
    await prisma.contribution.updateMany({
      where: { id: contribution.id, payoutStatus: "PROCESSING" },
      data: {
        payoutStatus: "RECONCILIATION_REQUIRED",
        payoutFailureReason: "Transfer call exceeded its safe processing window",
      },
    });
    await raisePaymentException(
      "CONTRIBUTION",
      contribution.id,
      "Route transfer may have completed before worker interruption; reconcile with Razorpay before any retry",
      { paymentId: contribution.razorpayPaymentId, transferOutcome: "unknown" },
    );
  }
  console.log(JSON.stringify({ level: "info", message: "Razorpay payments reconciled", providerPayments: seen.size }));
}

export const paymentsQueue = new Queue("payments", { connection: redis });

export async function processPaymentJob(job: Job) {
  if (job.name === "dispatch-payouts") await dispatchPayouts();
  if (job.name === "payout-transfer") await transferContribution(job.data.contributionId);
  if (job.name === "reconcile-payments") await reconcilePayments();
}
