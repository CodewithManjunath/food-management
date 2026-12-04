import { Queue } from "bullmq";
import { redis } from "./redis.js";

export const matchingQueue = new Queue("matching", { connection: redis });
export const deliveryQueue = new Queue("delivery", { connection: redis });
export const notificationQueue = new Queue("notifications", { connection: redis });
export const verificationQueue = new Queue("verification", { connection: redis });
export const paymentsQueue = new Queue("payments", { connection: redis });
