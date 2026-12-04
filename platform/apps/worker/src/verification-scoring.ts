export type VerificationEvidence = {
  hasRequiredRegistrationDocument: boolean;
  hasRequiredFssaiDocument: boolean;
  legalNameMatches: boolean;
  registrationNumberMatches: boolean;
  registryMatch: boolean | null;
  duplicateDocument: boolean;
};

export function scoreOrganisationVerification(evidence: VerificationEvidence) {
  let score = 0;
  if (evidence.hasRequiredRegistrationDocument && evidence.hasRequiredFssaiDocument) score += 0.3;
  if (evidence.legalNameMatches) score += 0.25;
  if (evidence.registrationNumberMatches) score += 0.2;
  if (evidence.registryMatch === true) score += 0.15;
  if (evidence.registryMatch === null) score += 0.15;
  if (!evidence.duplicateDocument) score += 0.1;
  return Math.round(score * 10000) / 10000;
}

export function verificationOutcome(score: number, autoApprove = 0.85, restricted = 0.5) {
  if (score >= autoApprove) return "APPROVED" as const;
  if (score >= restricted) return "LIMITED" as const;
  return "REJECTED" as const;
}
