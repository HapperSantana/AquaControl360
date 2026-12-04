import test from "node:test";
import assert from "node:assert/strict";
import { calculateWeeklyPayroll, isSevenCalendarDayPeriod } from "../src/utils/payroll-calculations.js";

test("weekly payroll calculates one unjustified absence using configurable divisor", () => {
  const result = calculateWeeklyPayroll({
    weeklySalary: 3600,
    unjustifiedAbsences: 1,
    workingDaysPerWeek: 6,
    absenceDeductionEnabled: true
  });
  assert.equal(result.dailyRate, 600);
  assert.equal(result.absenceDeduction, 600);
  assert.equal(result.grossAmount, 3600);
  assert.equal(result.netAmount, 3000);
  assert.equal(result.payableDays, 5);
});

test("justified absences are not passed into the deduction calculation; disabled deduction remains zero", () => {
  const result = calculateWeeklyPayroll({
    weeklySalary: 4200,
    unjustifiedAbsences: 2,
    workingDaysPerWeek: 6,
    absenceDeductionEnabled: false
  });
  assert.equal(result.absenceDeduction, 0);
  assert.equal(result.netAmount, 4200);
});

test("absence count is capped at configured working days", () => {
  const result = calculateWeeklyPayroll({ weeklySalary: 3000, unjustifiedAbsences: 8, workingDaysPerWeek: 6 });
  assert.equal(result.absenceCount, 6);
  assert.equal(result.payableDays, 0);
  assert.equal(result.netAmount, 0);
});

test("negative net pay and invalid divisors are rejected", () => {
  assert.throws(() => calculateWeeklyPayroll({ weeklySalary: 100, unjustifiedAbsences: 0, workingDaysPerWeek: 0 }), /entre 1 y 7/);
  assert.throws(() => calculateWeeklyPayroll({ weeklySalary: 100, unjustifiedAbsences: 0, workingDaysPerWeek: 6, otherAdjustments: -101 }), /neto negativo/);
});

test("payroll periods require exactly seven inclusive calendar days", () => {
  assert.equal(isSevenCalendarDayPeriod("2026-11-23", "2026-11-29"), true);
  assert.equal(isSevenCalendarDayPeriod("2026-11-23", "2026-11-28"), false);
  assert.equal(isSevenCalendarDayPeriod("2026-02-25", "2026-02-31"), false);
  assert.equal(isSevenCalendarDayPeriod("bad", "2026-11-29"), false);
});
