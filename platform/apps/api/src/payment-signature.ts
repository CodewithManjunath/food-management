import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyRazorpayWebhook(rawBody: Buffer, signature: string | undefined, secret: string) {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const supplied = Buffer.from(signature, "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
