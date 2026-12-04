import assert from "node:assert/strict";
import test from "node:test";
import { jobString, retryDelayMs, type QueueJob } from "./job-utils.js";

const job: QueueJob = {
  id: "job-id",
  queue: "matching",
  name: "match-donation",
  data: { foodPostId: "post-id" },
  attemptsMade: 0,
  opts: { attempts: 5 },
};

test("reads required string data from a persisted job", () => {
  assert.equal(jobString(job, "foodPostId"), "post-id");
});

test("rejects malformed or missing job data", () => {
  assert.throws(() => jobString(job, "missing"), /missing string field/);
  assert.throws(() => jobString({ ...job, data: { foodPostId: 1 } }, "foodPostId"), /missing string field/);
});

test("applies exponential retries with a bounded delay", () => {
  assert.equal(retryDelayMs(5000, 0), 5000);
  assert.equal(retryDelayMs(5000, 2), 20_000);
  assert.equal(retryDelayMs(60_000, 10), 15 * 60_000);
});
