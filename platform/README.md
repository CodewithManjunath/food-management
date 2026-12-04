# GoodFood Next — platform workspace

This is the separate Next.js, Express, Prisma/PostGIS, and BullMQ platform workspace. The existing Vite/Express application and its Vercel deployment remain unchanged; this workspace is not a production cutover and does not migrate existing users or data. It has not been deployed against live providers or production data.

## Architecture

```text
Mobile browser / PWA
        |
        v
Next.js web app (Tailwind, English/Hindi/Kannada)
        | HTTPS + short-lived Supabase Auth access token
        v
Express + TypeScript API -----> PostgreSQL + PostGIS (Prisma)
        |                              |
        |                              +-- users, orgs, food, delivery, payments
        |                              +-- automation decisions and audit trail
        |
        +--> Redis + BullMQ workers (matching, expiry, verification, notifications)
        +--> S3-compatible private object storage (signed uploads/downloads)
        +--> Razorpay (webhook-authoritative payment state; verified NGO payouts)
        +--> FCM / SMS-WhatsApp / email providers
        +--> Maps provider
        +--> Claude API (assistive extraction/moderation/support, never sole authority)
```

### Service boundaries

- **Web** owns responsive dashboards, map-first browsing, PWA shell, and localization. It never contains service-role, payment, AI, or storage secrets.
- **API** is the authorization and validation boundary. It validates Supabase Auth JWTs, resolves roles from PostgreSQL (never from client-submitted role claims), applies organization access checks, validates input, and applies rate limits and secure headers. API and workers share the application database; production deployments should use separate least-privilege database identities.
- **Workers** consume BullMQ jobs with bounded retries/backoff and structured logs. Failed jobs are retained by BullMQ for operator inspection; a dedicated dead-letter UI/queue dashboard is not included. Expiry, notification dispatch, payment reconciliation, payout dispatch, and weekly/monthly impact reports are scheduled; matching and other domain jobs are event-driven.
- **PostgreSQL/PostGIS** is the source of truth. The initial versioned SQL migration enables PostGIS, adds geography indexes, synchronizes location columns from validated coordinates, applies basic domain constraints, and protects audit logs from updates/deletes.
- **Object storage** is private by default. The API issues short-lived, scoped signed upload/download URLs; verification documents are not public. Photos can be served through controlled or explicitly public URLs.
- **Integrations** are isolated adapters so SMS, maps, AI, storage, and payment providers can be replaced without domain code depending on vendor SDKs.

### Autonomous operations and safeguards

Automation decisions are persisted with their input, outcome, reason, confidence, policy/model version, and timestamp. Decisions affecting verification, moderation, trust, matching, or disputes are auditable and reversible. Low-confidence, conflicting, suspicious, and provider-failure cases enter the exception queue; ordinary well-supported cases proceed automatically.

Initial verification policy defaults: confidence **>= 0.85** can auto-approve within configured policy; **0.50–0.849** receives restricted access and an exception item; **< 0.50** is rejected with a reason and appeal/resubmission path. Scores are evidence indicators, not proof of legal registration. Registry checks must use official, authorized sources; when a source is unavailable, the system records that limitation and does not fabricate a successful check. Payouts require a separately verified beneficiary and successful payment-provider checks.

Admin access is for read-only operational oversight and exception resolution, with an explicit, audited reversal action. It is not required for routine matching, expiry, notifications, or payment processing. AI is advisory and bounded by deterministic validation, configured policies, and escalation rules.

### Security and operational baseline

- Supabase Auth for email/password and Google identity in the first implementation; its SDK handles refresh-token rotation. The API validates signed access tokens using the project JWKS, then loads authorization roles from PostgreSQL. Apply RBAC, organization-scoped authorization, schema validation, rate limits, and secure headers.
- TLS in transit; managed database/storage encryption at rest; sensitive documents private with short-lived signed URLs. Never log tokens, payment secrets, raw identity documents, OTPs, or full webhook secrets.
- Webhook signature verification, idempotency keys, replay protection, and reconciliation. The verified Razorpay webhook—not the browser redirect—is authoritative for payment status.
- Data minimization, documented retention, export/deletion workflows, and legal holds where required by applicable Indian law. Do not claim DPDP/GDPR compliance until operational and legal controls are reviewed.
- Health/readiness endpoints, structured logs with correlation IDs, error reporting, queue metrics, backup/restore drills, and tested migrations.
- OTPs are stored as hashes and expire. Pickup/delivery proof is access-controlled. Sensitive location details are only shared with relevant parties.

## Data model

`prisma/schema.prisma` contains the initial domain schema for identity, organizations and verification, donations and requests, matching, delivery, events, contributions, notifications, automation/audit, exceptions, settings, and impact reports.

PostGIS note: `prisma/migrations/20261204150000_initial/migration.sql` enables PostGIS before creating the schema, adds GiST indexes, and keeps geography values synchronized from latitude/longitude. Geo queries use parameterized SQL. The database role used for initial migration must be allowed to create the PostGIS extension.

Use forward-only migrations; never edit a migration that has already been applied. Production deploys run migrations as a release step with a tested backup/rollback plan.

## Workspace layout

```text
platform/
  apps/
    web/                         # Next.js PWA, Tailwind, localized role dashboards
      app/                       # routes, layouts, server actions (non-privileged only)
      components/                # accessible mobile-first UI
      features/                  # map, donations, requests, events, impact
      messages/                  # en, hi, kn dictionaries
      public/                    # PWA icons and static assets
    api/                         # Express + TypeScript HTTP API
      src/
        modules/                 # auth, profiles, donations, matching, payments...
        common/                  # guards, validation, errors, logging
        integrations/            # Razorpay, S3, maps, messaging, AI adapters
    worker/                      # BullMQ processors and repeatable schedules
      src/jobs/                  # expiry, matching, dispatch, verification, reports
  packages/
    config/                      # shared typed environment/config validation
    contracts/                   # API schemas and shared domain types
    observability/               # logger, tracing, metrics conventions
  prisma/
    schema.prisma
    migrations/                  # Prisma migrations plus reviewed PostGIS SQL
  Dockerfile.api
  Dockerfile.worker
  Dockerfile.web
  docker-compose.yml             # local PostgreSQL/PostGIS, Redis, MinIO, app services
  package.json
  .env.example
  README.md
```

## Environment setup

1. Copy `.env.example` to `.env`; change all local placeholder passwords before exposing any ports. Keep `.env` out of version control.
2. Run `docker compose up --build`. This starts local PostGIS, Redis, MinIO, applies the checked-in migration, and starts the web, API, and worker services.
3. Create the private `goodfood-private` bucket in the MinIO console at `http://localhost:9001` before testing uploads. Configure bucket CORS for the web app origin, allowing `GET`/`PUT` and the `content-type`, `x-amz-checksum-sha256`, and `x-amz-server-side-encryption` headers. Local Supabase Auth credentials must be configured for sign-in; leave paid provider keys unset unless using provider test accounts.
4. For a non-Docker setup, install dependencies with `npm ci`, run `npm run db:generate`, then `npm run db:migrate:deploy` and `npm run db:seed`. Supply PostgreSQL/PostGIS and Redis first.
5. In hosted deployments, use managed PostGIS/Redis/object storage, a separate migration connection, per-environment secrets, TLS, backups and restore drills. Configure Supabase, Razorpay/webhooks, SMTP, SMS/WhatsApp, FCM, map tiles, and AI/registry endpoints before enabling the dependent feature.
6. Rotate any credentials that have ever been pasted into chat, screenshots, source control, or logs. Do not copy previously shared secrets into this template.

To grant the initial admin role, first have the intended owner sign in and complete profile creation. Then set `ADMIN_EMAIL` and `CONFIRM_ADMIN_PROMOTION` to that same email in the operator environment and run `npm run admin:promote`. This privileged CLI operation writes an audit record; never expose it as a public endpoint, and remove the temporary confirmation variables afterward.

The web/API/worker code can be built without live credentials. Live authentication, donation workflows, payment capture/payout, outbound notifications, document verification, and reports require provider configuration and end-to-end testing. Community impact figures are explicitly estimates; kilogram-based quantities are not inferred from meal/portion counts. Users can opt in to email reports; admins receive reports by default.

Scheduled worker jobs run in `Asia/Kolkata` for daily Razorpay reconciliation and weekly/monthly reports. Food expiry is scanned every five minutes, notification delivery is dispatched each minute, and eligible NGO payouts are queued every five minutes. These intervals should be reviewed against provider limits and operational SLAs before production.

## Delivery phases

Implemented in this workspace: architecture/schema/environment, Supabase-backed sign-in and role profiles, donation/request and event flows, map UI, matching/expiry/dispatch, verification and exception handling, Razorpay webhook/payout/reconciliation paths, impact/support UI, Docker/Compose, and CI checks.

Still required before calling this production-ready: live provider credentials and webhook validation, production bucket and registry onboarding, end-to-end tests with database/Redis/object storage, authorization and race-condition review, legal/privacy review, S3 bucket policy and orphaned-upload retention, deployment smoke tests, monitoring/alerting, and backup/restore drills. Donation photos are size/type/checksum validated and privately stored, but AI content moderation for those photos is not yet wired into publication. No production deployment or third-party integration has been verified.
