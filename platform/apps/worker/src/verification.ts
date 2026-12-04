import Anthropic from "@anthropic-ai/sdk";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { prisma } from "./db.js";
import { scoreOrganisationVerification, verificationOutcome } from "./verification-scoring.js";
import { numericSetting } from "./settings.js";

const s3 = new S3Client({
  region: process.env.S3_REGION || "ap-south-1",
  ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {}),
  ...(process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
    ? { credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY } }
    : {}),
});

type ExtractedDocument = {
  legal_name: string | null;
  registration_number: string | null;
  document_type: string | null;
  appears_complete: boolean;
};

function normalise(value: string | null | undefined) {
  return (value || "").normalize("NFKD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function extractDocument(key: string, mimeType: string): Promise<ExtractedDocument> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const model = process.env.ANTHROPIC_MODEL;
  if (!apiKey || !model) throw Object.assign(new Error("OCR/AI extraction is not configured"), { code: "PROVIDER_UNAVAILABLE" });
  if (!process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
    throw Object.assign(new Error("Private document storage is not configured"), { code: "PROVIDER_UNAVAILABLE" });
  }
  const response = await s3.send(new GetObjectCommand({
    Bucket: process.env.S3_BUCKET || "goodfood-private",
    Key: key,
  }));
  if (!response.Body) throw new Error("Verification document could not be read");
  const bytes = await response.Body.transformToByteArray();
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error("Verification document size is invalid");

  const data = Buffer.from(bytes).toString("base64");
  const attachment = mimeType === "application/pdf"
    ? {
      type: "document" as const,
      source: { type: "base64" as const, media_type: "application/pdf" as const, data },
    }
    : {
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: mimeType as "image/jpeg" | "image/png" | "image/webp",
        data,
      },
    };
  const client = new Anthropic({ apiKey });
  const result = await client.messages.create({
    model,
    max_tokens: 500,
    system: "Extract only visible registration facts from the document. Do not decide legal validity. Never infer unreadable values. Return null for missing or unclear fields.",
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "Extract the legal name, registration number, document type, and whether the document appears complete and legible." },
        attachment,
      ],
    }],
    tools: [{
      name: "extract_document_fields",
      description: "Return visible organisation registration details.",
      input_schema: {
        type: "object",
        properties: {
          legal_name: { type: ["string", "null"] },
          registration_number: { type: ["string", "null"] },
          document_type: { type: ["string", "null"] },
          appears_complete: { type: "boolean" },
        },
        required: ["legal_name", "registration_number", "document_type", "appears_complete"],
      },
    }],
    tool_choice: { type: "tool", name: "extract_document_fields" },
  });
  const fields = result.content.find((item) => item.type === "tool_use");
  if (!fields || fields.type !== "tool_use") throw new Error("Document extraction returned no structured fields");
  return fields.input as ExtractedDocument;
}

async function lookupRegistry(registrationNumber: string | null) {
  const endpoint = process.env.NGO_DARPAN_LOOKUP_URL;
  if (!endpoint || !registrationNumber) return null;
  const url = new URL(endpoint);
  url.searchParams.set("registration_number", registrationNumber);
  const response = await fetch(url, {
    headers: process.env.NGO_DARPAN_API_KEY
      ? { Authorization: `Bearer ${process.env.NGO_DARPAN_API_KEY}` }
      : {},
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Registry lookup failed with HTTP ${response.status}`);
  const data = await response.json() as { verified?: unknown; legalName?: unknown; registrationNumber?: unknown };
  return data.verified === true &&
    normalise(String(data.registrationNumber || "")) === normalise(registrationNumber) &&
    typeof data.legalName === "string"
    ? { verified: true, legalName: data.legalName }
    : { verified: false, legalName: typeof data.legalName === "string" ? data.legalName : null };
}

async function recordProviderFailure(organisationId: string, reason: string) {
  const decision = await prisma.automationDecision.create({
    data: {
      module: "organisation-verification",
      entityType: "ORGANISATION",
      entityId: organisationId,
      status: "FAILED",
      input: { providerConfigured: false },
      output: {},
      reason,
      policyVersion: "verification-v1",
    },
  });
  await prisma.$transaction([
    prisma.exceptionQueueItem.create({
      data: { decisionId: decision.id, flaggedWhy: reason },
    }),
    prisma.auditLog.create({
      data: {
        action: "AUTOMATED_VERIFICATION_FAILED",
        entityType: "ORGANISATION",
        entityId: organisationId,
        metadata: { decisionId: decision.id, reason },
      },
    }),
  ]);
}

export async function verifyOrganisation(organisationId: string) {
  const organisation = await prisma.organisation.findUnique({
    where: { id: organisationId },
    include: { documents: true },
  });
  if (!organisation || organisation.verificationStatus === "VERIFIED") return;
  if (!organisation.documents.length) {
    await recordProviderFailure(organisationId, "No verification documents were submitted");
    return;
  }

  let extracted: ExtractedDocument[];
  try {
    extracted = await Promise.all(organisation.documents.map((document) =>
      extractDocument(document.objectKey, document.mimeType)));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "PROVIDER_UNAVAILABLE") {
      await recordProviderFailure(organisationId, error instanceof Error ? error.message : "Verification provider unavailable");
      return;
    }
    throw error;
  }

  const requiredDocTypes = ["RESTAURANT", "CATERER"].includes(organisation.type)
    ? ["REGISTRATION_CERTIFICATE", "FSSAI"]
    : ["NGO_DARPAN", "REGISTRATION_CERTIFICATE"];
  const registrationDocument = organisation.documents.find((document) =>
    ["NGO_DARPAN", "REGISTRATION_CERTIFICATE"].includes(document.type));
  const fssaiDocument = organisation.documents.find((document) => document.type === "FSSAI");
  const allDocuments = await prisma.verificationDocument.findMany({
    where: {
      organisationId: { not: organisationId },
      sha256: { in: organisation.documents.map(({ sha256 }) => sha256) },
    },
    select: { sha256: true },
  });
  const existingHashes = new Set(allDocuments.map(({ sha256 }) => sha256));
  const duplicateDocument = organisation.documents.some((document) => existingHashes.has(document.sha256));
  const extractedRegistration = extracted.find((document) => document.registration_number)?.registration_number || null;
  const extractedName = extracted.find((document) => document.legal_name)?.legal_name || null;
  let registry: Awaited<ReturnType<typeof lookupRegistry>> = null;
  try {
    registry = await lookupRegistry(extractedRegistration);
  } catch {
    registry = null;
  }
  const completeRegistrationDocument = registrationDocument &&
    extracted.some((item) => item.appears_complete &&
      normalise(item.document_type).includes(normalise(registrationDocument.type)));
  const completeFssaiDocument = !fssaiDocument || extracted.some((item) =>
    item.appears_complete && normalise(item.document_type).includes("fssai"));
  const evidence = {
    hasRequiredRegistrationDocument: Boolean(completeRegistrationDocument) &&
      requiredDocTypes.some((type) => organisation.documents.some((document) => document.type === type)),
    hasRequiredFssaiDocument: !["RESTAURANT", "CATERER"].includes(organisation.type) ||
      Boolean(fssaiDocument && completeFssaiDocument),
    legalNameMatches: Boolean(extractedName && normalise(extractedName) === normalise(organisation.legalName)),
    registrationNumberMatches: Boolean(organisation.registrationNumber && extractedRegistration &&
      normalise(extractedRegistration) === normalise(organisation.registrationNumber)),
    registryMatch: registry ? registry.verified : process.env.NGO_DARPAN_LOOKUP_URL ? false : null,
    duplicateDocument,
  };
  const score = scoreOrganisationVerification(evidence);
  const autoApproveThreshold = await numericSetting(
    "verification.autoApproveThreshold",
    Number(process.env.VERIFICATION_AUTO_APPROVE_THRESHOLD || 0.85),
  );
  const restrictedThreshold = await numericSetting(
    "verification.restrictedThreshold",
    Number(process.env.VERIFICATION_RESTRICTED_THRESHOLD || 0.5),
  );
  const limitedVolume = await numericSetting(
    "verification.limitedVolume",
    Number(process.env.RESTRICTED_VOLUME_LIMIT || 50),
  );
  const outcome = verificationOutcome(score, autoApproveThreshold, restrictedThreshold);
  const status = outcome === "APPROVED" ? "VERIFIED" : outcome;
  const reasons = [
    evidence.legalNameMatches ? "legal name matched" : "legal name did not match",
    evidence.registrationNumberMatches ? "registration number matched" : "registration number did not match",
    registry ? (registry.verified ? "registry check matched" : "registry check did not match") : "no registry result available",
    duplicateDocument ? "duplicate document hash found" : "no exact duplicate document found",
  ];
  const inputSummary = {
    organisationId,
    declaredName: organisation.legalName,
    declaredRegistrationNumber: organisation.registrationNumber,
    documentTypes: organisation.documents.map(({ type }) => type),
    documentHashes: organisation.documents.map(({ sha256 }) => sha256),
    registryChecked: Boolean(process.env.NGO_DARPAN_LOOKUP_URL),
  };
  const decision = await prisma.automationDecision.create({
    data: {
      module: "organisation-verification",
      entityType: "ORGANISATION",
      entityId: organisationId,
      status: outcome,
      input: inputSummary,
      output: { evidence, extractedFields: { legalName: extractedName, registrationNumber: extractedRegistration } },
      reason: reasons.join("; "),
      confidence: score,
      policyVersion: "verification-v1",
      modelVersion: process.env.ANTHROPIC_MODEL || null,
    },
  });
  await prisma.$transaction(async (tx) => {
    await tx.organisation.update({
      where: { id: organisationId },
      data: {
        verificationStatus: status,
        verificationScore: score,
        dailyVolumeLimit: outcome === "LIMITED"
          ? limitedVolume
          : null,
        payoutEligible: false,
      },
    });
    await tx.auditLog.create({
      data: {
        action: "AUTOMATED_ORGANISATION_VERIFICATION",
        entityType: "ORGANISATION",
        entityId: organisationId,
        metadata: { decisionId: decision.id, outcome, confidence: score, policyVersion: "verification-v1" },
      },
    });
    if (outcome !== "APPROVED") {
      await tx.exceptionQueueItem.create({
        data: {
          decisionId: decision.id,
          flaggedWhy: outcome === "LIMITED"
            ? `Confidence ${score.toFixed(2)} is below auto-approval threshold: ${reasons.join("; ")}`
            : `Confidence ${score.toFixed(2)} is below restricted-access threshold: ${reasons.join("; ")}`,
        },
      });
    }
  });
}

export async function moderateEvent(eventId: string) {
  const event = await prisma.communityEvent.findUnique({
    where: { id: eventId },
    include: { organisation: true },
  });
  if (!event || event.status !== "PENDING") return;
  const duplicate = await prisma.communityEvent.findFirst({
    where: {
      id: { not: event.id },
      organisationId: event.organisationId,
      title: { equals: event.title, mode: "insensitive" },
      startsAt: { gte: new Date(event.startsAt.getTime() - 24 * 60 * 60_000), lte: new Date(event.startsAt.getTime() + 24 * 60 * 60_000) },
    },
  });
  const ruleValid = event.startsAt > new Date() && Boolean(event.address) &&
    ["VERIFIED", "LIMITED"].includes(event.organisation.verificationStatus);
  let moderation: { safe: boolean; reason: string } = {
    safe: false,
    reason: "AI moderation is not configured; human review is required",
  };
  const model = process.env.ANTHROPIC_MODEL;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (model && apiKey) {
    const client = new Anthropic({ apiKey });
    const result = await client.messages.create({
      model,
      max_tokens: 200,
      system: "Moderate community event text for scams, threats, hateful content, or dangerous activity. Do not judge protected traits. Return only whether it is safe and a short reason.",
      messages: [{ role: "user", content: `${event.title}\n${event.description}` }],
      tools: [{
        name: "moderation_result",
        description: "Provide event moderation outcome.",
        input_schema: {
          type: "object",
          properties: { safe: { type: "boolean" }, reason: { type: "string" } },
          required: ["safe", "reason"],
        },
      }],
      tool_choice: { type: "tool", name: "moderation_result" },
    });
    const block = result.content.find((item) => item.type === "tool_use");
    if (block?.type === "tool_use") moderation = block.input as { safe: boolean; reason: string };
  }

  const trusted = event.organisation.trustTier >= 3;
  const flagged = duplicate || !ruleValid || !moderation.safe;
  const outcome = flagged ? "FLAGGED" : trusted ? "APPROVED" : "LIMITED";
  const eventStatus = flagged ? "PENDING" : trusted ? "PUBLISHED" : "LIMITED";
  const reason = duplicate
    ? "Possible duplicate event"
    : !ruleValid
      ? "Organiser verification, date, or location check failed"
      : moderation.reason;
  const decision = await prisma.automationDecision.create({
    data: {
      module: "event-verification",
      entityType: "COMMUNITY_EVENT",
      entityId: event.id,
      status: outcome,
      input: { organisationId: event.organisationId, startsAt: event.startsAt, title: event.title, duplicate: Boolean(duplicate) },
      output: { safe: moderation.safe, trusted, status: eventStatus },
      reason,
      confidence: flagged ? 0.4 : trusted ? 0.95 : 0.75,
      policyVersion: "event-v1",
      modelVersion: model || null,
    },
  });
  await prisma.$transaction(async (tx) => {
    await tx.communityEvent.update({ where: { id: event.id }, data: { status: eventStatus } });
    await tx.auditLog.create({
      data: {
        action: "AUTOMATED_EVENT_REVIEW",
        entityType: "COMMUNITY_EVENT",
        entityId: event.id,
        metadata: { decisionId: decision.id, outcome, reason },
      },
    });
    if (flagged) {
      await tx.exceptionQueueItem.create({
        data: { decisionId: decision.id, flaggedWhy: reason },
      });
    }
  });
}
