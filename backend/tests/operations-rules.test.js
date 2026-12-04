import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateMetersDrilled,
  calculateEffectiveHours,
  inventoryBalanceDelta,
  calculateWeightedAverageCost,
  calculateIssueCost
} from "../src/utils/operations-rules.js";

test("meters drilled is derived from final and initial depth", () => {
  assert.equal(calculateMetersDrilled(50, 62.5), 12.5);
  assert.equal(calculateMetersDrilled(62.5, 62.5), 0);
  assert.throws(() => calculateMetersDrilled(70, 60), /mayor o igual/);
});

test("effective hours subtract downtime from the recorded shift", () => {
  assert.equal(calculateEffectiveHours("08:00", "17:00", 1), 8);
  assert.equal(calculateEffectiveHours("08:00:00", "17:00:00", 0.5), 8.5);
  assert.throws(() => calculateEffectiveHours("17:00", "08:00", 0), /anterior/);
  assert.throws(() => calculateEffectiveHours("08:00", "17:00", 10), /superan/);
});

test("inventory movement types change stock with the correct sign", () => {
  assert.equal(inventoryBalanceDelta("PURCHASE_IN", 100), 100);
  assert.equal(inventoryBalanceDelta("ISSUE_OUT", 15), -15);
  assert.equal(inventoryBalanceDelta("RETURN_IN", 2), 2);
  assert.throws(() => inventoryBalanceDelta("UNKNOWN", 1), /no reconocido/);
});

test("weighted average cost and project issue cost are calculated", () => {
  assert.equal(calculateWeightedAverageCost(100, 20, 100, 30), 25);
  assert.equal(calculateWeightedAverageCost(0, 0, 50, 27.1234), 27.1234);
  assert.equal(calculateIssueCost(12.5, 25), 312.5);
});
