import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";

type JobOptions = {
  jobId?: string;
  delay?: number;
  attempts?: number;
  backoff?: { type: "exponential"; delay: number };
  removeOnComplete?: boolean | number;
};

function createQueue(queue: string) {
  return {
    async add(name: string, data: object, options: JobOptions = {}) {
      const dedupeKey = options.jobId ?? `${queue}:${randomUUID()}`;
      const payload = JSON.parse(JSON.stringify(data)) as Prisma.InputJsonValue;
      await prisma.backgroundJob.upsert({
        where: { dedupeKey },
        create: {
          queue,
          name,
          payload,
          dedupeKey,
          maxAttempts: options.attempts ?? 5,
          retryDelayMs: Math.max(1, Math.min(15 * 60_000, Math.trunc(options.backoff?.delay ?? 1000))),
          scheduledAt: new Date(Date.now() + Math.max(0, options.delay ?? 0)),
        },
        update: {},
      });
      return { id: dedupeKey };
    },
  };
}

export const matchingQueue = createQueue("matching");
export const deliveryQueue = createQueue("delivery");
export const notificationQueue = createQueue("notifications");
export const verificationQueue = createQueue("verification");
export const paymentsQueue = createQueue("payments");
