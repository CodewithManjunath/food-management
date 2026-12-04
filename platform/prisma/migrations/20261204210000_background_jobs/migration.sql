CREATE TYPE "goodfood_platform"."BackgroundJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "goodfood_platform"."background_jobs" (
    "id" UUID NOT NULL,
    "queue" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "goodfood_platform"."BackgroundJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "retryDelayMs" INTEGER NOT NULL DEFAULT 1000,
    "scheduledAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "lastError" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "background_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "background_jobs_dedupeKey_key" ON "goodfood_platform"."background_jobs"("dedupeKey");
CREATE INDEX "background_jobs_status_scheduledAt_createdAt_idx"
  ON "goodfood_platform"."background_jobs"("status", "scheduledAt", "createdAt");
CREATE INDEX "background_jobs_queue_status_scheduledAt_idx"
  ON "goodfood_platform"."background_jobs"("queue", "status", "scheduledAt");
