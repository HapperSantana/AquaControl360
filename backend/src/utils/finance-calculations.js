export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function calculateOutstanding(total, paid) {
  return roundMoney(Math.max(0, Number(total || 0) - Number(paid || 0)));
}

export function calculateBudgetVariance(approvedBudget, recognizedCosts) {
  const budget = Number(approvedBudget || 0);
  const costs = Number(recognizedCosts || 0);
  const variance = roundMoney(costs - budget);
  return {
    amount: variance,
    percentage: budget > 0 ? roundMoney((variance / budget) * 100) : null,
    condition: variance > 0 ? "OVER_BUDGET" : variance < 0 ? "UNDER_BUDGET" : "ON_BUDGET"
  };
}

export function calculateProjectProfitability(contractedAmount, recognizedCosts) {
  // Si no existe un importe contratado, no se calcula la rentabilidad.
  if (contractedAmount == null) {
    return {
      profit: null,
      marginPercent: null
    };
  }

  const revenue = Number(contractedAmount);
  const costs = Number(recognizedCosts ?? 0);
  const profit = roundMoney(revenue - costs);

  return {
    profit,
    marginPercent: revenue > 0
      ? roundMoney((profit / revenue) * 100)
      : null
  };
}

export function calculateInvoiceStatus(totalAmount, paidAmount) {
  const outstanding = calculateOutstanding(totalAmount, paidAmount);
  if (outstanding <= 0.001) return "PAID";
  if (Number(paidAmount || 0) > 0) return "PARTIALLY_PAID";
  return "REGISTERED";
}
