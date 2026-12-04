export const INVENTORY_IN_TYPES = Object.freeze(["PURCHASE_IN", "RETURN_IN", "ADJUSTMENT_IN", "TRANSFER_IN"]);
export const INVENTORY_OUT_TYPES = Object.freeze(["ISSUE_OUT", "ADJUSTMENT_OUT", "TRANSFER_OUT"]);

export function calculateMetersDrilled(depthStartM, depthEndM) {
  const start = Number(depthStartM);
  const end = Number(depthEndM);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
    throw new RangeError("La profundidad final debe ser mayor o igual a la inicial.");
  }
  return Number((end - start).toFixed(2));
}

function timeToMinutes(value) {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) {
    throw new TypeError("La hora debe tener formato HH:mm o HH:mm:ss.");
  }
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function calculateEffectiveHours(startTime, endTime, downtimeHours = 0) {
  const downtime = Number(downtimeHours || 0);
  if (!Number.isFinite(downtime) || downtime < 0) throw new RangeError("Las horas de inactividad no pueden ser negativas.");
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (end < start) throw new RangeError("La hora final no puede ser anterior a la inicial en un mismo turno.");
  const grossHours = (end - start) / 60;
  if (downtime > grossHours) throw new RangeError("Las horas de inactividad superan la duración del turno.");
  return Number((grossHours - downtime).toFixed(2));
}

export function inventoryBalanceDelta(movementType, quantity) {
  const amount = Number(quantity);
  if (!Number.isFinite(amount) || amount <= 0) throw new RangeError("La cantidad debe ser mayor que cero.");
  if (INVENTORY_IN_TYPES.includes(movementType)) return amount;
  if (INVENTORY_OUT_TYPES.includes(movementType)) return -amount;
  throw new TypeError("Tipo de movimiento de inventario no reconocido.");
}

export function calculateWeightedAverageCost(currentStock, currentAverageCost, incomingQuantity, incomingUnitCost) {
  const stock = Number(currentStock);
  const average = Number(currentAverageCost);
  const quantity = Number(incomingQuantity);
  const unitCost = Number(incomingUnitCost);
  if (![stock, average, quantity, unitCost].every(Number.isFinite) || stock < 0 || average < 0 || quantity <= 0 || unitCost < 0) {
    throw new RangeError("Datos inválidos para calcular el costo promedio.");
  }
  if (stock + quantity === 0) return 0;
  return Number((((stock * average) + (quantity * unitCost)) / (stock + quantity)).toFixed(4));
}

export function calculateIssueCost(quantity, averageCost) {
  const amount = Number(quantity) * Number(averageCost);
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError("No se pudo calcular el costo de salida.");
  return Number(amount.toFixed(2));
}
