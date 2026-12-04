import assert from "node:assert/strict";
import test from "node:test";
import { estimateImpact } from "./impact-metrics.js";

test("keeps mass and meal units distinct while labeling impact estimates", () => {
  assert.deepEqual(
    estimateImpact({ kg: 10, meals: 4, portions: 3 }, 2, 2.5),
    { kgDiverted: 10, mealsSaved: 27, co2KgSaved: 25 },
  );
});
