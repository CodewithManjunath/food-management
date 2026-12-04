const maxRetryDelayMs = 15 * 60_000;

export type QueueJob = {
  id: string;
  queue: string;
  name: string;
  data: Record<string, unknown>;
  attemptsMade: number;
  opts: { attempts: number };
};

export function retryDelayMs(baseDelayMs: number, attempts: number): number {
  const baseDelay = Math.max(1, Math.min(maxRetryDelayMs, Math.trunc(baseDelayMs)));
  const retryNumber = Math.max(0, Math.min(10, Math.trunc(attempts)));
  return Math.min(maxRetryDelayMs, baseDelay * 2 ** retryNumber);
}

export function jobString(job: QueueJob, key: string): string {
  const value = job.data[key];
  if (typeof value !== "string") {
    throw new Error(`Job ${job.id} is missing string field "${key}"`);
  }
  return value;
}
