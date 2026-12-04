import { z } from "zod";

const optionalUrl = z.string().url().optional().or(z.literal(""));
const optionalCronSecret = z.preprocess(
  (value) => value === "" ? undefined : value,
  z.string().min(32).optional(),
);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_ORIGIN: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1).default("postgresql://goodfood:change-me@localhost:5432/goodfood"),
  SUPABASE_URL: optionalUrl,
  SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  AUTH_JWKS_URL: optionalUrl,
  AUTH_AUDIENCE: z.string().default("authenticated"),
  S3_ENDPOINT: optionalUrl,
  S3_REGION: z.string().default("ap-south-1"),
  S3_BUCKET: z.string().default("goodfood-private"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  APP_ENCRYPTION_KEY: z.string().optional(),
  MATCH_RADIUS_KM: z.coerce.number().positive().default(25),
  MATCH_RESPONSE_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(10),
  VERIFICATION_AUTO_APPROVE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.85),
  VERIFICATION_RESTRICTED_THRESHOLD: z.coerce.number().min(0).max(1).default(0.5),
  CRON_SECRET: optionalCronSecret,
});

export const config = schema.parse(process.env);

if (config.NODE_ENV === "production") {
  const missing = [
    !config.SUPABASE_URL && "SUPABASE_URL",
    !config.AUTH_JWKS_URL && "AUTH_JWKS_URL",
    !config.SUPABASE_PUBLISHABLE_KEY && "SUPABASE_PUBLISHABLE_KEY",
  ].filter(Boolean);
  if (missing.length) {
    throw new Error(`Missing production environment variables: ${missing.join(", ")}`);
  }
}
