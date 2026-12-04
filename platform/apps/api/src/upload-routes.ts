import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { verificationQueue } from "./queues.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";
import { inspectObject, signUpload } from "./storage.js";

export const uploadRouter = Router();

uploadRouter.post("/uploads/sign", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = z.object({
    scope: z.enum(["photos", "verification"]),
    mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i),
    sizeBytes: z.number().int().positive().max(5 * 1024 * 1024),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid file upload" });
  if (parsed.data.scope === "verification" && !req.appUser!.organisation) {
    return res.status(403).json({ error: "Organisation profile required for verification uploads" });
  }
  if (parsed.data.scope === "photos" && !["DONOR", "ORGANISATION"].includes(req.appUser!.role)) {
    return res.status(403).json({ error: "This account cannot upload donation photos" });
  }
  const signed = await signUpload(
    req.appUser!.id,
    parsed.data.scope,
    parsed.data.mimeType,
    parsed.data.sha256.toLowerCase(),
    parsed.data.sizeBytes,
  );
  res.json({ ...signed, expiresInSeconds: 300 });
});

uploadRouter.post("/verification/documents", requireIdentity, loadAppUser, async (req, res) => {
  const input = z.object({
    type: z.enum([
      "NGO_DARPAN", "REGISTRATION_CERTIFICATE", "SECTION_12A", "SECTION_80G",
      "FSSAI", "PAN", "BANK_PROOF", "IDENTITY", "OTHER",
    ]),
    objectKey: z.string().min(1).max(500),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: input.error.issues[0]?.message || "Invalid document" });
  const user = req.appUser!;
  const organisation = user.organisation;
  if (!organisation || !["NGO", "ORGANISATION"].includes(user.role)) {
    return res.status(403).json({ error: "Organisation profile required" });
  }
  const prefix = `${user.id}/verification/`;
  if (!input.data.objectKey.startsWith(prefix)) return res.status(403).json({ error: "Document does not belong to this account" });
  const object = await inspectObject(input.data.objectKey);
  if (!object.sizeBytes || object.sizeBytes > 5 * 1024 * 1024 || !object.sha256) {
    return res.status(400).json({ error: "Uploaded document is missing, oversized, or has no verified checksum" });
  }
  const document = await prisma.verificationDocument.create({
    data: {
      organisationId: organisation.id,
      type: input.data.type,
      objectKey: input.data.objectKey,
      sha256: object.sha256,
      mimeType: object.mimeType,
      sizeBytes: object.sizeBytes,
    },
  });
  res.status(201).json({ id: document.id, type: document.type, createdAt: document.createdAt });
});

uploadRouter.post("/verification/submit", requireIdentity, loadAppUser, async (req, res) => {
  const user = req.appUser!;
  const organisation = user.organisation;
  if (!organisation || !["NGO", "ORGANISATION"].includes(user.role)) {
    return res.status(403).json({ error: "Organisation profile required" });
  }
  const documents = await prisma.verificationDocument.findMany({
    where: { organisationId: organisation.id },
    select: { type: true },
  });
  const types = new Set(documents.map(({ type }) => type));
  const hasRegistration = types.has("NGO_DARPAN") || types.has("REGISTRATION_CERTIFICATE");
  const requiresFssai = ["RESTAURANT", "CATERER"].includes(organisation.type);
  if (!hasRegistration || (requiresFssai && !types.has("FSSAI"))) {
    return res.status(400).json({
      error: requiresFssai
        ? "Add a registration document and valid FSSAI document before submitting"
        : "Add an NGO Darpan ID document or registration certificate before submitting",
    });
  }
  await prisma.$transaction([
    prisma.organisation.update({
      where: { id: organisation.id },
      data: { verificationStatus: "PENDING" },
    }),
    prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: "ORGANISATION_VERIFICATION_SUBMITTED",
        entityType: "ORGANISATION",
        entityId: organisation.id,
        metadata: { documentCount: documents.length },
      },
    }),
  ]);
  await verificationQueue.add("verify-organisation", { organisationId: organisation.id }, {
    jobId: `verify-organisation:${organisation.id}:${Date.now()}`,
    attempts: 4,
    backoff: { type: "exponential", delay: 5000 },
  });
  res.status(202).json({ status: "PENDING", message: "Verification is processing" });
});
