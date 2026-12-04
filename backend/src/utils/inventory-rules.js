import {
  inventoryBalanceDelta,
  calculateWeightedAverageCost,
  calculateIssueCost
} from "./operations-rules.js";

export { inventoryBalanceDelta, calculateWeightedAverageCost, calculateIssueCost };

export function calculateStockStatus(currentStock, minimumStock) {
  const stock = Number(currentStock);
  const minimum = Number(minimumStock);
  if (![stock, minimum].every(Number.isFinite) || stock < 0 || minimum < 0) {
    throw new RangeError("Existencia o inventario mínimo inválido.");
  }
  if (stock <= 0) return "OUT_OF_STOCK";
  if (stock <= minimum) return "LOW_STOCK";
  return "AVAILABLE";
}
