import assert from "node:assert/strict";
import test from "node:test";
import { isFoodSafeToHandle } from "./expiry.js";

test("food is actionable only before its consume-by deadline", () => {
  const now = new Date("2030-01-01T10:00:00Z");
  assert.equal(isFoodSafeToHandle("OPEN", new Date("2030-01-01T10:01:00Z"), now), true);
  assert.equal(isFoodSafeToHandle("PICKED_UP", new Date("2030-01-01T09:59:00Z"), now), false);
  assert.equal(isFoodSafeToHandle("DELIVERED", new Date("2030-01-01T11:00:00Z"), now), false);
});
