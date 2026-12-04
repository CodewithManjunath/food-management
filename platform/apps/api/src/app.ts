import express from "express";
import { timingSafeEqual } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { config } from "./config.js";
import { errorHandler } from "./middleware/errors.js";
import { router } from "./routes.js";
import { razorpayWebhook } from "./razorpay-webhook.js";

export const app = express();

app.set("trust proxy", 1);
app.use(helmet());
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && origin !== config.APP_ORIGIN) {
    return res.status(403).json({ error: "Origin not allowed" });
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-Id");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  return next();
});
app.use("/api", rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false }));
app.use("/api/deliveries", rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false }));
app.post("/api/webhooks/razorpay", express.raw({ type: "application/json", limit: "1mb" }), razorpayWebhook);
app.post("/api/cron/jobs", async (_req, res) => {
  const expected = config.CRON_SECRET;
  if (!expected) return res.status(503).json({ error: "Job runner is not configured" });
  const authorization = _req.headers.authorization;
  const expectedAuthorization = `Bearer ${expected}`;
  const authorized = typeof authorization === "string" &&
    Buffer.byteLength(authorization) === Buffer.byteLength(expectedAuthorization) &&
    timingSafeEqual(Buffer.from(authorization), Buffer.from(expectedAuthorization));
  if (!authorized) return res.status(401).json({ error: "Unauthorized" });

  try {
    const { processJobBatch } = await import("../../worker/src/worker.js");
    return res.json(await processJobBatch(10));
  } catch (error) {
    console.error(JSON.stringify({
      level: "error",
      message: "Serverless job batch failed",
      error: error instanceof Error ? error.message : "Unknown job runner error",
    }));
    return res.status(500).json({ error: "Job batch failed" });
  }
});
app.use(express.json({ limit: "100kb" }));
app.use("/api", router);
app.use(errorHandler);
