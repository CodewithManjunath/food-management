export type MatchCandidate = {
  id: string;
  latitude: number;
  longitude: number;
  capacityKg: number | null;
  verificationStatus: "VERIFIED" | "LIMITED" | "PENDING" | "REJECTED";
  trustTier: number;
  dailyVolumeLimit: number | null;
};

export type MatchDonation = {
  latitude: number;
  longitude: number;
  quantity: number;
  consumeBy: Date;
};

export type RankedCandidate = MatchCandidate & { distanceKm: number; score: number };

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const value = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function rankCandidates(
  donation: MatchDonation,
  candidates: MatchCandidate[],
  radiusKm: number,
  now = new Date(),
): RankedCandidate[] {
  if (donation.consumeBy <= now) return [];
  return candidates.flatMap((candidate) => {
    if (!["VERIFIED", "LIMITED"].includes(candidate.verificationStatus)) return [];
    if (candidate.verificationStatus === "LIMITED" && candidate.dailyVolumeLimit != null &&
        donation.quantity > candidate.dailyVolumeLimit) return [];
    if (candidate.capacityKg != null && candidate.capacityKg < donation.quantity) return [];

    const distance = distanceKm(
      donation.latitude, donation.longitude, candidate.latitude, candidate.longitude,
    );
    if (distance > radiusKm) return [];
    const distanceScore = 40 * (1 - distance / radiusKm);
    const capacityScore = candidate.capacityKg == null ? 10 : 20;
    const trustScore = Math.min(20, Math.max(0, candidate.trustTier) * 4);
    const verificationScore = candidate.verificationStatus === "VERIFIED" ? 20 : 10;
    return [{
      ...candidate,
      distanceKm: Math.round(distance * 1000) / 1000,
      score: Math.round((distanceScore + capacityScore + trustScore + verificationScore) * 100) / 100,
    }];
  }).sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm || a.id.localeCompare(b.id));
}
