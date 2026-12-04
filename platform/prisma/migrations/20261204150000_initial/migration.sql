-- CreateSchema
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE SCHEMA IF NOT EXISTS "public";
CREATE SCHEMA IF NOT EXISTS "goodfood_platform";
SET search_path TO "goodfood_platform", "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('DONOR', 'NGO', 'VOLUNTEER', 'ORGANISATION', 'ADMIN');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'RESTRICTED', 'SUSPENDED', 'DELETED');

-- CreateEnum
CREATE TYPE "OrganisationType" AS ENUM ('NGO', 'NONPROFIT', 'RESTAURANT', 'CATERER', 'EVENT_HOST', 'OTHER');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('NOT_STARTED', 'PENDING', 'VERIFIED', 'LIMITED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "VerificationDocumentType" AS ENUM ('NGO_DARPAN', 'REGISTRATION_CERTIFICATE', 'SECTION_12A', 'SECTION_80G', 'FSSAI', 'PAN', 'BANK_PROOF', 'IDENTITY', 'OTHER');

-- CreateEnum
CREATE TYPE "FoodKind" AS ENUM ('DONATION', 'REQUEST');

-- CreateEnum
CREATE TYPE "DietType" AS ENUM ('VEGETARIAN', 'NON_VEGETARIAN', 'VEGAN', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "PackagingType" AS ENUM ('SEALED', 'FOOD_GRADE', 'REUSABLE', 'LOOSE', 'OTHER');

-- CreateEnum
CREATE TYPE "FoodPostStatus" AS ENUM ('OPEN', 'MATCHED', 'CLAIMED', 'PICKED_UP', 'DELIVERED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'DECLINED', 'TIMED_OUT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('ASSIGNING', 'ASSIGNED', 'ACCEPTED', 'PICKED_UP', 'DELIVERED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('PENDING', 'LIMITED', 'PUBLISHED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ContributionStatus" AS ENUM ('CREATED', 'AUTHORIZED', 'PAID', 'FAILED', 'REFUNDED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'PROCESSING', 'SENT', 'RECONCILIATION_REQUIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "AutomationStatus" AS ENUM ('APPROVED', 'LIMITED', 'REJECTED', 'FLAGGED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ExceptionStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "AppealStatus" AS ENUM ('OPEN', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('PUSH', 'SMS', 'WHATSAPP', 'EMAIL', 'IN_APP');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'READ');

-- CreateEnum
CREATE TYPE "ReportPeriod" AS ENUM ('WEEKLY', 'MONTHLY');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "authSubject" VARCHAR(255) NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "phone" VARCHAR(20),
    "name" VARCHAR(120) NOT NULL,
    "role" "UserRole" NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "locale" VARCHAR(10) NOT NULL DEFAULT 'en',
    "trustScore" INTEGER NOT NULL DEFAULT 50,
    "trustUpdatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isAvailable" BOOLEAN NOT NULL DEFAULT false,
    "reportsOptIn" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "location" geography(Point, 4326),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organisations" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "type" "OrganisationType" NOT NULL,
    "legalName" VARCHAR(200) NOT NULL,
    "displayName" VARCHAR(160) NOT NULL,
    "registrationNumber" VARCHAR(100),
    "fssaiNumber" VARCHAR(50),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "verificationScore" DECIMAL(5,4),
    "trustTier" INTEGER NOT NULL DEFAULT 0,
    "dailyVolumeLimit" INTEGER,
    "payoutEligible" BOOLEAN NOT NULL DEFAULT false,
    "has12AApproval" BOOLEAN NOT NULL DEFAULT false,
    "has80GApproval" BOOLEAN NOT NULL DEFAULT false,
    "razorpayAccountId" VARCHAR(100),
    "address" VARCHAR(500),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "location" geography(Point, 4326),
    "capacityKg" DECIMAL(10,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "organisations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_documents" (
    "id" UUID NOT NULL,
    "organisationId" UUID NOT NULL,
    "type" "VerificationDocumentType" NOT NULL,
    "objectKey" VARCHAR(500) NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "extractedData" JSONB,
    "expiresAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "food_posts" (
    "id" UUID NOT NULL,
    "kind" "FoodKind" NOT NULL,
    "status" "FoodPostStatus" NOT NULL DEFAULT 'OPEN',
    "donorId" UUID,
    "authorId" UUID NOT NULL,
    "donorOrganisationId" UUID,
    "requestOrganisationId" UUID,
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(2000),
    "foodType" VARCHAR(120) NOT NULL,
    "diet" "DietType" NOT NULL DEFAULT 'UNKNOWN',
    "quantity" DECIMAL(10,2) NOT NULL,
    "quantityUnit" VARCHAR(20) NOT NULL DEFAULT 'kg',
    "preparedAt" TIMESTAMPTZ(6),
    "consumeBy" TIMESTAMPTZ(6) NOT NULL,
    "packaging" "PackagingType" NOT NULL,
    "photoKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pickupAddress" VARCHAR(500),
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "location" geography(Point, 4326),
    "safetyNotes" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "food_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "match_offers" (
    "id" UUID NOT NULL,
    "foodPostId" UUID NOT NULL,
    "organisationId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "score" DECIMAL(7,4) NOT NULL,
    "distanceKm" DECIMAL(9,3) NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'OFFERED',
    "offeredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responseDeadline" TIMESTAMPTZ(6) NOT NULL,
    "respondedAt" TIMESTAMPTZ(6),

    CONSTRAINT "match_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deliveries" (
    "id" UUID NOT NULL,
    "foodPostId" UUID NOT NULL,
    "organisationId" UUID NOT NULL,
    "volunteerId" UUID,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'ASSIGNING',
    "pickupOtpHash" VARCHAR(128),
    "dropoffOtpHash" VARCHAR(128),
    "pickupOtpExpiresAt" TIMESTAMPTZ(6),
    "dropoffOtpExpiresAt" TIMESTAMPTZ(6),
    "pickupOtpAttempts" INTEGER NOT NULL DEFAULT 0,
    "dropoffOtpAttempts" INTEGER NOT NULL DEFAULT 0,
    "assignedAt" TIMESTAMPTZ(6),
    "acceptDeadline" TIMESTAMPTZ(6),
    "acceptedAt" TIMESTAMPTZ(6),
    "pickedUpAt" TIMESTAMPTZ(6),
    "deliveredAt" TIMESTAMPTZ(6),
    "pickupProofKey" VARCHAR(500),
    "deliveryProofKey" VARCHAR(500),
    "failureReason" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "community_events" (
    "id" UUID NOT NULL,
    "organisationId" UUID NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "startsAt" TIMESTAMPTZ(6) NOT NULL,
    "endsAt" TIMESTAMPTZ(6),
    "address" VARCHAR(500) NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "location" geography(Point, 4326),
    "status" "EventStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "community_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contributions" (
    "id" UUID NOT NULL,
    "contributorId" UUID NOT NULL,
    "recipientId" UUID,
    "generalPool" BOOLEAN NOT NULL DEFAULT false,
    "amountPaise" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "status" "ContributionStatus" NOT NULL DEFAULT 'CREATED',
    "razorpayOrderId" VARCHAR(100),
    "razorpayPaymentId" VARCHAR(100),
    "idempotencyKey" VARCHAR(200),
    "routeTransferId" VARCHAR(100),
    "payoutTransferredAt" TIMESTAMPTZ(6),
    "payoutStatus" "PayoutStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "payoutFailureReason" VARCHAR(500),
    "receiptNumber" VARCHAR(100),
    "receiptObjectKey" VARCHAR(500),
    "recurringPlanId" VARCHAR(100),
    "recurringContributionId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "contributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_webhook_events" (
    "id" UUID NOT NULL,
    "providerEventId" VARCHAR(150) NOT NULL,
    "contributionId" UUID,
    "eventType" VARCHAR(100) NOT NULL,
    "payload" JSONB NOT NULL,
    "signatureVerified" BOOLEAN NOT NULL,
    "processedAt" TIMESTAMPTZ(6),
    "receivedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'QUEUED',
    "templateKey" VARCHAR(120) NOT NULL,
    "payload" JSONB NOT NULL,
    "dedupeKey" VARCHAR(200) NOT NULL,
    "providerMessageId" VARCHAR(200),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "failureReason" VARCHAR(500),
    "scheduledAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "token" VARCHAR(500) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_decisions" (
    "id" UUID NOT NULL,
    "module" VARCHAR(80) NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" VARCHAR(100) NOT NULL,
    "status" "AutomationStatus" NOT NULL,
    "input" JSONB NOT NULL,
    "output" JSONB NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "confidence" DECIMAL(5,4),
    "policyVersion" VARCHAR(80) NOT NULL,
    "modelVersion" VARCHAR(120),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "decision_reversals" (
    "id" UUID NOT NULL,
    "decisionId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "decision_reversals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exception_queue" (
    "id" UUID NOT NULL,
    "decisionId" UUID NOT NULL,
    "status" "ExceptionStatus" NOT NULL DEFAULT 'OPEN',
    "flaggedWhy" VARCHAR(2000) NOT NULL,
    "resolution" VARCHAR(2000),
    "resolvedById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(6),

    CONSTRAINT "exception_queue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trust_events" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "reasonCode" VARCHAR(80) NOT NULL,
    "evidence" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trust_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appeals" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" VARCHAR(100) NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "status" "AppealStatus" NOT NULL DEFAULT 'OPEN',
    "resolution" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(6),

    CONSTRAINT "appeals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "action" VARCHAR(120) NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" VARCHAR(100) NOT NULL,
    "requestId" VARCHAR(100),
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" VARCHAR(120) NOT NULL,
    "value" JSONB NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "updatedBy" UUID,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "impact_reports" (
    "id" UUID NOT NULL,
    "period" "ReportPeriod" NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "metrics" JSONB NOT NULL,
    "objectKey" VARCHAR(500),
    "generatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailedAt" TIMESTAMPTZ(6),

    CONSTRAINT "impact_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_cases" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "subject" VARCHAR(180) NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    "automatedDisposition" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "abuse_reports" (
    "id" UUID NOT NULL,
    "reporterId" UUID NOT NULL,
    "targetUserId" UUID NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" VARCHAR(100) NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "details" VARCHAR(2000) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abuse_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_contributions" (
    "id" UUID NOT NULL,
    "contributorId" UUID NOT NULL,
    "recipientId" UUID,
    "generalPool" BOOLEAN NOT NULL DEFAULT false,
    "amountPaise" BIGINT NOT NULL,
    "interval" VARCHAR(20) NOT NULL,
    "razorpayPlanId" VARCHAR(100),
    "razorpaySubscriptionId" VARCHAR(100),
    "idempotencyKey" VARCHAR(200) NOT NULL,
    "subscriptionUrl" VARCHAR(500),
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "recurring_contributions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_authSubject_key" ON "users"("authSubject");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE INDEX "users_role_status_idx" ON "users"("role", "status");

-- CreateIndex
CREATE INDEX "users_trustScore_status_idx" ON "users"("trustScore", "status");

-- CreateIndex
CREATE UNIQUE INDEX "organisations_ownerId_key" ON "organisations"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "organisations_razorpayAccountId_key" ON "organisations"("razorpayAccountId");

-- CreateIndex
CREATE INDEX "organisations_type_verificationStatus_isActive_idx" ON "organisations"("type", "verificationStatus", "isActive");

-- CreateIndex
CREATE INDEX "organisations_verificationStatus_verificationScore_idx" ON "organisations"("verificationStatus", "verificationScore");

-- CreateIndex
CREATE UNIQUE INDEX "verification_documents_objectKey_key" ON "verification_documents"("objectKey");

-- CreateIndex
CREATE INDEX "verification_documents_organisationId_type_idx" ON "verification_documents"("organisationId", "type");

-- CreateIndex
CREATE INDEX "food_posts_kind_status_consumeBy_idx" ON "food_posts"("kind", "status", "consumeBy");

-- CreateIndex
CREATE INDEX "food_posts_donorId_createdAt_idx" ON "food_posts"("donorId", "createdAt");

-- CreateIndex
CREATE INDEX "food_posts_requestOrganisationId_status_idx" ON "food_posts"("requestOrganisationId", "status");

-- CreateIndex
CREATE INDEX "match_offers_organisationId_status_responseDeadline_idx" ON "match_offers"("organisationId", "status", "responseDeadline");

-- CreateIndex
CREATE UNIQUE INDEX "match_offers_foodPostId_sequence_key" ON "match_offers"("foodPostId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_foodPostId_key" ON "deliveries"("foodPostId");

-- CreateIndex
CREATE INDEX "deliveries_volunteerId_status_assignedAt_idx" ON "deliveries"("volunteerId", "status", "assignedAt");

-- CreateIndex
CREATE INDEX "deliveries_organisationId_status_idx" ON "deliveries"("organisationId", "status");

-- CreateIndex
CREATE INDEX "community_events_status_startsAt_idx" ON "community_events"("status", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_razorpayOrderId_key" ON "contributions"("razorpayOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_razorpayPaymentId_key" ON "contributions"("razorpayPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_idempotencyKey_key" ON "contributions"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_routeTransferId_key" ON "contributions"("routeTransferId");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_receiptNumber_key" ON "contributions"("receiptNumber");

-- CreateIndex
CREATE INDEX "contributions_contributorId_createdAt_idx" ON "contributions"("contributorId", "createdAt");

-- CreateIndex
CREATE INDEX "contributions_recipientId_status_idx" ON "contributions"("recipientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_providerEventId_key" ON "payment_webhook_events"("providerEventId");

-- CreateIndex
CREATE INDEX "payment_webhook_events_contributionId_receivedAt_idx" ON "payment_webhook_events"("contributionId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupeKey_key" ON "notifications"("dedupeKey");

-- CreateIndex
CREATE INDEX "notifications_status_scheduledAt_idx" ON "notifications"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_token_key" ON "push_subscriptions"("token");

-- CreateIndex
CREATE INDEX "push_subscriptions_userId_idx" ON "push_subscriptions"("userId");

-- CreateIndex
CREATE INDEX "automation_decisions_module_entityType_entityId_createdAt_idx" ON "automation_decisions"("module", "entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "automation_decisions_status_confidence_createdAt_idx" ON "automation_decisions"("status", "confidence", "createdAt");

-- CreateIndex
CREATE INDEX "decision_reversals_decisionId_createdAt_idx" ON "decision_reversals"("decisionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "exception_queue_decisionId_key" ON "exception_queue"("decisionId");

-- CreateIndex
CREATE INDEX "exception_queue_status_createdAt_idx" ON "exception_queue"("status", "createdAt");

-- CreateIndex
CREATE INDEX "trust_events_userId_createdAt_idx" ON "trust_events"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "appeals_status_createdAt_idx" ON "appeals"("status", "createdAt");

-- CreateIndex
CREATE INDEX "appeals_userId_createdAt_idx" ON "appeals"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_createdAt_idx" ON "audit_logs"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_createdAt_idx" ON "audit_logs"("actorId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "impact_reports_period_periodStart_periodEnd_key" ON "impact_reports"("period", "periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "support_cases_status_createdAt_idx" ON "support_cases"("status", "createdAt");

-- CreateIndex
CREATE INDEX "support_cases_userId_createdAt_idx" ON "support_cases"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "abuse_reports_entityType_entityId_status_idx" ON "abuse_reports"("entityType", "entityId", "status");

-- CreateIndex
CREATE INDEX "abuse_reports_targetUserId_createdAt_idx" ON "abuse_reports"("targetUserId", "createdAt");

-- CreateIndex
CREATE INDEX "abuse_reports_reporterId_createdAt_idx" ON "abuse_reports"("reporterId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "abuse_reports_targetUserId_reporterId_entityType_entityId_key" ON "abuse_reports"("targetUserId", "reporterId", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_contributions_razorpaySubscriptionId_key" ON "recurring_contributions"("razorpaySubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_contributions_idempotencyKey_key" ON "recurring_contributions"("idempotencyKey");

-- CreateIndex
CREATE INDEX "recurring_contributions_contributorId_status_idx" ON "recurring_contributions"("contributorId", "status");

-- AddForeignKey
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_documents" ADD CONSTRAINT "verification_documents_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_posts" ADD CONSTRAINT "food_posts_donorId_fkey" FOREIGN KEY ("donorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_posts" ADD CONSTRAINT "food_posts_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_posts" ADD CONSTRAINT "food_posts_donorOrganisationId_fkey" FOREIGN KEY ("donorOrganisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_posts" ADD CONSTRAINT "food_posts_requestOrganisationId_fkey" FOREIGN KEY ("requestOrganisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_offers" ADD CONSTRAINT "match_offers_foodPostId_fkey" FOREIGN KEY ("foodPostId") REFERENCES "food_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_offers" ADD CONSTRAINT "match_offers_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_foodPostId_fkey" FOREIGN KEY ("foodPostId") REFERENCES "food_posts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_volunteerId_fkey" FOREIGN KEY ("volunteerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_events" ADD CONSTRAINT "community_events_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_contributorId_fkey" FOREIGN KEY ("contributorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_recurringContributionId_fkey" FOREIGN KEY ("recurringContributionId") REFERENCES "recurring_contributions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES "contributions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "decision_reversals" ADD CONSTRAINT "decision_reversals_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "automation_decisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "decision_reversals" ADD CONSTRAINT "decision_reversals_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_queue" ADD CONSTRAINT "exception_queue_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "automation_decisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trust_events" ADD CONSTRAINT "trust_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abuse_reports" ADD CONSTRAINT "abuse_reports_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abuse_reports" ADD CONSTRAINT "abuse_reports_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_contributions" ADD CONSTRAINT "recurring_contributions_contributorId_fkey" FOREIGN KEY ("contributorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_contributions" ADD CONSTRAINT "recurring_contributions_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Keep searchable geography columns synchronized with validated coordinates.
CREATE OR REPLACE FUNCTION goodfood_sync_location() RETURNS trigger AS $$
BEGIN
    IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN
        NEW.location := NULL;
    ELSE
        NEW.location := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_sync_location
BEFORE INSERT OR UPDATE OF latitude, longitude ON "users"
FOR EACH ROW EXECUTE FUNCTION goodfood_sync_location();

CREATE TRIGGER organisations_sync_location
BEFORE INSERT OR UPDATE OF latitude, longitude ON "organisations"
FOR EACH ROW EXECUTE FUNCTION goodfood_sync_location();

CREATE TRIGGER food_posts_sync_location
BEFORE INSERT OR UPDATE OF latitude, longitude ON "food_posts"
FOR EACH ROW EXECUTE FUNCTION goodfood_sync_location();

CREATE TRIGGER community_events_sync_location
BEFORE INSERT OR UPDATE OF latitude, longitude ON "community_events"
FOR EACH ROW EXECUTE FUNCTION goodfood_sync_location();

ALTER TABLE "users" ADD CONSTRAINT users_coordinates_valid CHECK (
    (("latitude" IS NULL AND "longitude" IS NULL) OR
     ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND
      "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180))
);
ALTER TABLE "organisations" ADD CONSTRAINT organisations_coordinates_valid CHECK (
    (("latitude" IS NULL AND "longitude" IS NULL) OR
     ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND
      "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180))
);
ALTER TABLE "food_posts" ADD CONSTRAINT food_posts_coordinates_valid CHECK (
    "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180
);
ALTER TABLE "food_posts" ADD CONSTRAINT food_posts_quantity_positive CHECK ("quantity" > 0);
ALTER TABLE "community_events" ADD CONSTRAINT community_events_coordinates_valid CHECK (
    "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180
);
ALTER TABLE "contributions" ADD CONSTRAINT contributions_amount_positive CHECK ("amountPaise" > 0);

CREATE INDEX users_location_gix ON "users" USING GIST ("location");
CREATE INDEX organisations_location_gix ON "organisations" USING GIST ("location");
CREATE INDEX food_posts_location_gix ON "food_posts" USING GIST ("location");
CREATE INDEX community_events_location_gix ON "community_events" USING GIST ("location");

CREATE OR REPLACE FUNCTION goodfood_reject_audit_log_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only
BEFORE UPDATE OR DELETE ON "audit_logs"
FOR EACH ROW EXECUTE FUNCTION goodfood_reject_audit_log_mutation();
