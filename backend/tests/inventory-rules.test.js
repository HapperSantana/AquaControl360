import test from "node:test";
import assert from "node:assert/strict";
import { calculateStockStatus, calculateWeightedAverageCost, inventoryBalanceDelta } from "../src/utils/inventory-rules.js";

test("stock status respects zero and minimum stock thresholds", () => {
  assert.equal(calculateStockStatus(0, 10), "OUT_OF_STOCK");
  assert.equal(calculateStockStatus(5, 10), "LOW_STOCK");
  assert.equal(calculateStockStatus(10, 10), "LOW_STOCK");
  assert.equal(calculateStockStatus(10.001, 10), "AVAILABLE");
});

test("weighted average is preserved when inventory is adjusted in", () => {
  assert.equal(calculateWeightedAverageCost(100, 20, 100, 30), 25);
  assert.equal(inventoryBalanceDelta("ADJUSTMENT_IN", 5), 5);
  assert.equal(inventoryBalanceDelta("ADJUSTMENT_OUT", 3), -3);
});
