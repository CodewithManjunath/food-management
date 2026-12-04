import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { retryDelayMs } from "./job-utils.js";

type JobOptions = {
  jobId?: string;
  delay?: number;
  attempts?: number;
  backoff?: { type: "exponential"; delay: number };
};

export async function enqueueJob(
  queue: string,
  name: string,
  data: object,
  options: JobOptions = {},
) {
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
      retryDelayMs: retryDelayMs(options.backoff?.delay ?? 1000, 0),
      scheduledAt: new Date(Date.now() + Math.max(0, options.delay ?? 0)),
    },
    update: {},
  });
}
