import { app } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";

export default app;

if (process.env.VERCEL !== "1") {
  const server = app.listen(config.PORT, () => {
    console.log(JSON.stringify({ level: "info", message: "GoodFood API started", port: config.PORT }));
  });

  async function shutdown(signal: string) {
    console.log(JSON.stringify({ level: "info", message: "Shutting down", signal }));
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}
