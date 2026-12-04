import assert from "node:assert/strict";
import test from "node:test";
import { rankCandidates, type MatchCandidate } from "./matching.js";

const donation = {
  latitude: 12.9716,
  longitude: 77.5946,
  quantity: 20,
  consumeBy: new Date("2030-01-01T00:00:00Z"),
};
const candidate = (id: string, patch: Partial<MatchCandidate> = {}): MatchCandidate => ({
  id,
  latitude: 12.98,
  longitude: 77.6,
  capacityKg: 50,
  verificationStatus: "VERIFIED",
  trustTier: 3,
  dailyVolumeLimit: null,
  ...patch,
});

test("ranks nearby verified organisations ahead of distant candidates", () => {
  const ranked = rankCandidates(donation, [
    candidate("far", { latitude: 13.15, longitude: 77.8 }),
    candidate("near"),
  ], 25);
  assert.equal(ranked[0]?.id, "near");
});

test("excludes unverified, over-capacity, over-limit, and out-of-radius matches", () => {
  const ranked = rankCandidates(donation, [
    candidate("pending", { verificationStatus: "PENDING" }),
    candidate("small", { capacityKg: 5 }),
    candidate("limited", { verificationStatus: "LIMITED", dailyVolumeLimit: 10 }),
    candidate("far", { latitude: 14, longitude: 78 }),
  ], 25);
  assert.deepEqual(ranked, []);
});

test("expired food is never matched", () => {
  assert.deepEqual(
    rankCandidates({ ...donation, consumeBy: new Date("2020-01-01T00:00:00Z") }, [candidate("ngo")], 25),
    [],
  );
});

test("uses a stable tie-break when match scores are equal", () => {
  const ranked = rankCandidates(donation, [candidate("z"), candidate("a")], 25);
  assert.deepEqual(ranked.map(({ id }) => id), ["a", "z"]);
});
