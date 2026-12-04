import { app } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { redis } from "./redis.js";

const server = app.listen(config.PORT, () => {
  console.log(JSON.stringify({ level: "info", message: "GoodFood API started", port: config.PORT }));
});

async function shutdown(signal: string) {
  console.log(JSON.stringify({ level: "info", message: "Shutting down", signal }));
  server.close(async () => {
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
