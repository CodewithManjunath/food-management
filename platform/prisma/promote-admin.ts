import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const connectionString = process.env.DATABASE_URL;
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
if (!connectionString) throw new Error("DATABASE_URL is required");
if (!email || process.env.CONFIRM_ADMIN_PROMOTION?.trim().toLowerCase() !== email) {
  throw new Error("Set ADMIN_EMAIL and CONFIRM_ADMIN_PROMOTION to the same account email");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

try {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new Error("No GoodFood profile exists for ADMIN_EMAIL; the user must sign in first");
  if (user.status !== "ACTIVE") throw new Error("Only active users can be promoted");

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } }),
    prisma.auditLog.create({
      data: {
        action: "ADMIN_ROLE_GRANTED",
        entityType: "USER",
        entityId: user.id,
        metadata: { email, method: "operator_cli" },
      },
    }),
  ]);
  console.log(JSON.stringify({ level: "info", message: "Admin role granted", userId: user.id }));
} finally {
  await prisma.$disconnect();
}
