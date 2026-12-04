import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required to seed settings");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const defaults = [
  ["matching.radiusKm", 25, "Maximum distance for donation matching (km)."],
  ["matching.responseTimeoutMinutes", 10, "Minutes an organisation has to accept a match offer."],
  ["verification.autoApproveThreshold", 0.85, "Minimum confidence for automatic verification."],
  ["verification.restrictedThreshold", 0.5, "Minimum confidence for limited access."],
  ["verification.limitedVolume", 50, "Maximum daily quantity for limited organisations."],
  ["dispatch.radiusKm", 25, "Maximum volunteer dispatch distance (km)."],
  ["dispatch.acceptTimeoutMinutes", 5, "Minutes a volunteer has to accept dispatch."],
  ["impact.mealsPerKg", 2, "Estimated meals per kilogram diverted; disclose as an estimate."],
  ["impact.co2KgPerKg", 2.5, "Estimated kg CO2 avoided per kg diverted; disclose as an estimate."],
] as const;

try {
  for (const [key, value, description] of defaults) {
    await prisma.systemSetting.upsert({
      where: { key },
      update: {},
      create: { key, value, description },
    });
  }
} finally {
  await prisma.$disconnect();
}
