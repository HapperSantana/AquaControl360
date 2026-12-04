/**
 * Cálculo de pre-nómina administrativa.
 * No sustituye el cálculo fiscal/legal de nómina ni genera CFDI.
 */
export function calculateWeeklyPayroll({
  weeklySalary,
  unjustifiedAbsences = 0,
  workingDaysPerWeek = 6,
  absenceDeductionEnabled = true,
  otherAdjustments = 0
}) {
  const salary = Number(weeklySalary);
  const absences = Number(unjustifiedAbsences);
  const workingDays = Number(workingDaysPerWeek);
  const adjustments = Number(otherAdjustments);

  if (!Number.isFinite(salary) || salary < 0) throw new RangeError("El salario semanal debe ser un número no negativo.");
  if (!Number.isInteger(absences) || absences < 0) throw new RangeError("Las faltas injustificadas deben ser un entero no negativo.");
  if (!Number.isInteger(workingDays) || workingDays < 1 || workingDays > 7) throw new RangeError("Los días laborables por semana deben estar entre 1 y 7.");
  if (!Number.isFinite(adjustments)) throw new RangeError("Los ajustes deben ser numéricos.");

  const countedAbsences = Math.min(absences, workingDays);
  const payableDays = Math.max(workingDays - countedAbsences, 0);
  const grossAmount = roundMoney(salary);
  const dailyRate = workingDays > 0 ? salary / workingDays : 0;
  const absenceDeduction = absenceDeductionEnabled
    ? roundMoney(dailyRate * countedAbsences)
    : 0;
  const otherAdjustmentAmount = roundMoney(adjustments);
  const netAmount = roundMoney(grossAmount - absenceDeduction + otherAdjustmentAmount);

  if (netAmount < 0) throw new RangeError("Los descuentos y ajustes no pueden producir un neto negativo.");

  return {
    weeklySalary: roundMoney(salary),
    payableDays,
    absenceCount: countedAbsences,
    absenceDeduction,
    otherAdjustments: otherAdjustmentAmount,
    grossAmount,
    netAmount,
    dailyRate: roundMoney(dailyRate)
  };
}

export function isSevenCalendarDayPeriod(startDate, endDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endDate))) return false;
  const startIso = `${startDate}T00:00:00Z`;
  const endIso = `${endDate}T00:00:00Z`;
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  if (new Date(start).toISOString().slice(0, 10) !== startDate) return false;
  if (new Date(end).toISOString().slice(0, 10) !== endDate) return false;
  return end - start === 6 * 24 * 60 * 60 * 1000;
}

export function roundMoney(value) {
  return Number(Number(value).toFixed(2));
}
