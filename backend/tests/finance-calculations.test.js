import test from "node:test";
import assert from "node:assert/strict";
import {
  roundMoney,
  calculateOutstanding,
  calculateBudgetVariance,
  calculateProjectProfitability,
  calculateInvoiceStatus
} from "../src/utils/finance-calculations.js";

test("roundMoney rounds currency amounts to two decimals", () => {
  assert.equal(roundMoney(12.345), 12.35);
  assert.equal(roundMoney(12.344), 12.34);
});

test("calculateOutstanding never returns a negative balance", () => {
  assert.equal(calculateOutstanding(100, 25.5), 74.5);
  assert.equal(calculateOutstanding(100, 100), 0);
  assert.equal(calculateOutstanding(100, 110), 0);
});

test("budget variance distinguishes under, on and over budget", () => {
  assert.deepEqual(calculateBudgetVariance(1000, 1200), { amount: 200, percentage: 20, condition: "OVER_BUDGET" });
  assert.deepEqual(calculateBudgetVariance(1000, 800), { amount: -200, percentage: -20, condition: "UNDER_BUDGET" });
  assert.deepEqual(calculateBudgetVariance(1000, 1000), { amount: 0, percentage: 0, condition: "ON_BUDGET" });
  assert.equal(calculateBudgetVariance(0, 100).percentage, null);
});

test("project profitability uses contracted amount less recognized project costs", () => {
  assert.deepEqual(calculateProjectProfitability(180000, 85750), { profit: 94250, marginPercent: 52.36 });
  assert.deepEqual(calculateProjectProfitability(0, 10), { profit: -10, marginPercent: null });
});

test("supplier invoice status follows outstanding balance", () => {
  assert.equal(calculateInvoiceStatus(100, 0), "REGISTERED");
  assert.equal(calculateInvoiceStatus(100, 40), "PARTIALLY_PAID");
  assert.equal(calculateInvoiceStatus(100, 100), "PAID");
});
