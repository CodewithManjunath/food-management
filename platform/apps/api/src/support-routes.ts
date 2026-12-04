import Anthropic from "@anthropic-ai/sdk";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { loadAppUser, requireIdentity } from "./middleware/auth.js";

export const supportRouter = Router();

const patterns: Array<[string, RegExp]> = [
  ["FOOD_SAFETY", /food safety|unsafe|spoiled|allerg|expired/i],
  ["NO_SHOW", /no.?show|did not arrive|missed pickup|late delivery/i],
  ["PAYMENT", /payment|refund|receipt|80g|donation amount/i],
  ["VERIFICATION", /verification|registration|fssai|ngo darpan/i],
];

function redactContactDetails(text: string) {
  return text.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, "[phone]");
}

function faqAnswer(category: string) {
  switch (category) {
    case "FOOD_SAFETY":
      return "Food should be collected and consumed before its listed consume-by time. Do not collect food if its safety window has passed; report a concern from the post.";
    case "NO_SHOW":
      return "Volunteer assignments that are not accepted in time are automatically offered to another nearby volunteer. A delivery dispute has been recorded for follow-up.";
    case "PAYMENT":
      return "Payment status is confirmed by Razorpay's signed webhook. Receipts are available in your contribution history after a successful capture.";
    case "VERIFICATION":
      return "Submit the requested registration documents from your organisation profile. Automated checks may restrict features or add an item to the exception queue.";
    default:
      return "You can browse food on the map, create an account to share or claim food, and use your dashboard to track activity.";
  }
}

supportRouter.post("/support/chat", requireIdentity, loadAppUser, async (req, res) => {
  const parsed = z.object({ message: z.string().trim().min(2).max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Message is required" });
  const message = parsed.data.message;
  const category = patterns.find(([, pattern]) => pattern.test(message))?.[0] || "GENERAL";
  const requiresCase = ["FOOD_SAFETY", "NO_SHOW", "PAYMENT", "VERIFICATION"].includes(category);
  let answer = faqAnswer(category);
  let aiAssisted = false;
  const key = process.env.ANTHROPIC_API_KEY;
  const model = process.env.ANTHROPIC_MODEL;
  if (!requiresCase && key && model) {
    const client = new Anthropic({ apiKey: key });
    const result = await client.messages.create({
      model,
      max_tokens: 300,
      system: "You are GoodFood's support assistant. Answer only general FAQs about food donations and platform use. Never request passwords, OTPs, payment details, government identity numbers, or private pickup addresses. Do not claim to resolve a payment, legal verification, food safety, or delivery dispute; route those to support.",
      messages: [{ role: "user", content: redactContactDetails(message).slice(0, 1000) }],
    });
    const text = result.content.find((block) => block.type === "text");
    if (text?.type === "text") {
      answer = text.text;
      aiAssisted = true;
    }
  }

  let caseId: string | null = null;
  if (requiresCase) {
    const supportCase = await prisma.supportCase.create({
      data: {
        userId: req.appUser!.id,
        category,
        subject: `${category.toLowerCase().replace("_", " ")} support`,
        description: message,
        automatedDisposition: { route: category, automaticResolution: false },
      },
    });
    caseId = supportCase.id;
  }
  await prisma.auditLog.create({
    data: {
      actorId: req.appUser!.id,
      action: "SUPPORT_CHAT",
      entityType: caseId ? "SUPPORT_CASE" : "SUPPORT",
      entityId: caseId || req.appUser!.id,
      metadata: { category, aiAssisted, caseCreated: Boolean(caseId) },
    },
  });
  res.json({ answer, category, caseId, aiAssisted });
});
