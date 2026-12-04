import assert from "node:assert/strict";
import test from "node:test";
import { scoreOrganisationVerification, verificationOutcome } from "./verification-scoring.js";

test("auto-approves only a complete, matching, non-duplicate application", () => {
  const score = scoreOrganisationVerification({
    hasRequiredRegistrationDocument: true,
    hasRequiredFssaiDocument: true,
    legalNameMatches: true,
    registrationNumberMatches: true,
    registryMatch: null,
    duplicateDocument: false,
  });
  assert.equal(score, 1);
  assert.equal(verificationOutcome(score), "APPROVED");
});

test("registry mismatch and duplicate evidence reduce confidence", () => {
  const score = scoreOrganisationVerification({
    hasRequiredRegistrationDocument: true,
    hasRequiredFssaiDocument: true,
    legalNameMatches: true,
    registrationNumberMatches: true,
    registryMatch: false,
    duplicateDocument: true,
  });
  assert.equal(score, 0.75);
  assert.equal(verificationOutcome(score), "LIMITED");
});

test("maps low scores to rejection and the boundary to limited access", () => {
  assert.equal(verificationOutcome(0.4999), "REJECTED");
  assert.equal(verificationOutcome(0.5), "LIMITED");
  assert.equal(verificationOutcome(0.85), "APPROVED");
});
