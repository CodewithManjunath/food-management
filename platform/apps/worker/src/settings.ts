import { prisma } from "./db.js";

export async function numericSetting(key: string, fallback: number) {
  const setting = await prisma.systemSetting.findUnique({ where: { key }, select: { value: true } });
  return typeof setting?.value === "number" && Number.isFinite(setting.value) ? setting.value : fallback;
}
