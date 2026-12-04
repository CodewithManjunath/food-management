import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { verifyRazorpayWebhook } from "./payment-signature.js";

test("accepts only a valid HMAC over the exact webhook bytes", () => {
  const body = Buffer.from('{"event":"payment.captured"}');
  const signature = createHmac("sha256", "webhook-secret").update(body).digest("hex");
  assert.equal(verifyRazorpayWebhook(body, signature, "webhook-secret"), true);
  assert.equal(verifyRazorpayWebhook(Buffer.from(`${body} `), signature, "webhook-secret"), false);
});

test("rejects missing, malformed, and wrong-length signatures safely", () => {
  const body = Buffer.from("{}");
  assert.equal(verifyRazorpayWebhook(body, undefined, "secret"), false);
  assert.equal(verifyRazorpayWebhook(body, "abc", "secret"), false);
  assert.equal(verifyRazorpayWebhook(body, "0".repeat(64), "secret"), false);
});
