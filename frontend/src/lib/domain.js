/**
 * Catálogos de estados, etiquetas en español y transiciones.
 * Las transiciones replican las reglas del backend solo para mostrar las
 * acciones disponibles; el backend sigue siendo la autoridad (responde 409).
 */

// tone: neutral | info | success | warning | danger | water
export const PROJECT_STATUS = {
  LEAD: { label: "Prospecto", tone: "neutral" },
  PLANNED: { label: "Planeado", tone: "info" },
  IN_PROGRESS: { label: "En ejecución", tone: "water" },
  ON_HOLD: { label: "En pausa", tone: "warning" },
  TESTING: { label: "En pruebas", tone: "info" },
  COMPLETED: { label: "Concluido", tone: "success" },
  DELIVERED: { label: "Entregado", tone: "success" },
  CANCELLED: { label: "Cancelado", tone: "danger" }
};
export const PROJECT_TRANSITIONS = {
  LEAD: ["PLANNED", "CANCELLED"],
  PLANNED: ["IN_PROGRESS", "ON_HOLD", "CANCELLED"],
  IN_PROGRESS: ["ON_HOLD", "TESTING", "COMPLETED"],
  ON_HOLD: ["IN_PROGRESS", "CANCELLED"],
  TESTING: ["IN_PROGRESS", "COMPLETED"],
  COMPLETED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: []
};

export const WELL_STATUS = {
  PLANNED: { label: "Planeado", tone: "info" },
  DRILLING: { label: "En perforación", tone: "water" },
  CONSTRUCTION: { label: "Construcción", tone: "info" },
  CLEANING: { label: "Limpieza", tone: "info" },
  TESTING: { label: "Aforo / pruebas", tone: "info" },
  EQUIPPED: { label: "Equipado", tone: "success" },
  ACTIVE: { label: "Activo", tone: "success" },
  INACTIVE: { label: "Inactivo", tone: "warning" },
  CLOSED: { label: "Cerrado", tone: "neutral" }
};
export const WELL_TRANSITIONS = {
  PLANNED: ["DRILLING", "CLOSED"],
  DRILLING: ["CONSTRUCTION", "INACTIVE", "CLOSED"],
  CONSTRUCTION: ["CLEANING", "TESTING", "INACTIVE", "CLOSED"],
  CLEANING: ["TESTING", "INACTIVE", "CLOSED"],
  TESTING: ["EQUIPPED", "ACTIVE", "INACTIVE", "CLOSED"],
  EQUIPPED: ["ACTIVE", "INACTIVE", "CLOSED"],
  ACTIVE: ["INACTIVE", "CLOSED"],
  INACTIVE: ["ACTIVE", "CLOSED"],
  CLOSED: []
};

export const WORK_ORDER_STATUS = {
  PENDING: { label: "Pendiente", tone: "neutral" },
  SCHEDULED: { label: "Programada", tone: "info" },
  IN_PROGRESS: { label: "En ejecución", tone: "water" },
  PAUSED: { label: "En pausa", tone: "warning" },
  COMPLETED: { label: "Concluida", tone: "success" },
  CANCELLED: { label: "Cancelada", tone: "danger" }
};
export const WORK_ORDER_TRANSITIONS = {
  PENDING: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["PAUSED", "COMPLETED"],
  PAUSED: ["IN_PROGRESS", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: []
};

export const QUOTATION_STATUS = {
  DRAFT: { label: "Borrador", tone: "neutral" },
  SENT: { label: "Enviada", tone: "info" },
  ACCEPTED: { label: "Aceptada", tone: "success" },
  REJECTED: { label: "Rechazada", tone: "danger" },
  EXPIRED: { label: "Vencida", tone: "warning" },
  CONVERTED: { label: "Convertida a proyecto", tone: "water" }
};

export const CONTRACT_STATUS = {
  DRAFT: { label: "Borrador", tone: "neutral" },
  SIGNED: { label: "Firmado", tone: "success" },
  ACTIVE: { label: "Vigente", tone: "success" },
  CLOSED: { label: "Cerrado", tone: "neutral" },
  CANCELLED: { label: "Cancelado", tone: "danger" }
};

export const PROSPECT_STAGE = {
  NEW: { label: "Nuevo", tone: "info" },
  CONTACTED: { label: "Contactado", tone: "info" },
  QUALIFIED: { label: "Calificado", tone: "water" },
  QUOTED: { label: "Cotizado", tone: "water" },
  WON: { label: "Ganado", tone: "success" },
  LOST: { label: "Perdido", tone: "danger" }
};

export const MACHINERY_STATUS = {
  AVAILABLE: { label: "Disponible", tone: "success" },
  ASSIGNED: { label: "Asignada", tone: "water" },
  MAINTENANCE: { label: "Mantenimiento", tone: "warning" },
  OUT_OF_SERVICE: { label: "Fuera de servicio", tone: "danger" }
};

export const PRODUCT_TYPES = {
  FUEL: "Combustible",
  DRILLING_FLUID: "Fluido de perforación",
  MATERIAL: "Material",
  SPARE_PART: "Refacción",
  PUMP: "Bomba",
  SOLAR_COMPONENT: "Componente solar",
  OTHER: "Otro"
};

export const STOCK_STATUS = {
  AVAILABLE: { label: "Disponible", tone: "success" },
  LOW_STOCK: { label: "Stock bajo", tone: "warning" },
  OUT_OF_STOCK: { label: "Sin existencia", tone: "danger" }
};

export const MOVEMENT_TYPES = {
  PURCHASE_IN: { label: "Entrada por compra", dir: 1 },
  RETURN_IN: { label: "Devolución", dir: 1 },
  ADJUSTMENT_IN: { label: "Ajuste (+)", dir: 1 },
  TRANSFER_IN: { label: "Traspaso (+)", dir: 1 },
  ISSUE_OUT: { label: "Salida / consumo", dir: -1 },
  ADJUSTMENT_OUT: { label: "Ajuste (−)", dir: -1 },
  TRANSFER_OUT: { label: "Traspaso (−)", dir: -1 }
};

export const RECEIVABLE_STATUS = {
  OPEN: { label: "Abierta", tone: "info" },
  PARTIALLY_PAID: { label: "Pago parcial", tone: "warning" },
  PAID: { label: "Pagada", tone: "success" },
  CANCELLED: { label: "Cancelada", tone: "neutral" }
};

export const PAYABLE_STATUS = {
  REGISTERED: { label: "Registrada", tone: "info" },
  PARTIALLY_PAID: { label: "Pago parcial", tone: "warning" },
  PAID: { label: "Pagada", tone: "success" },
  DISPUTED: { label: "En disputa", tone: "danger" },
  CANCELLED: { label: "Cancelada", tone: "neutral" }
};

export const PRIORITY = {
  OVERDUE: { label: "Vencida", tone: "danger" },
  DUE_TODAY: { label: "Vence hoy", tone: "danger" },
  DUE_SOON: { label: "Vence en ≤ 7 días", tone: "warning" },
  UPCOMING: { label: "Por vencer", tone: "info" },
  NO_DUE_DATE: { label: "Sin vencimiento", tone: "neutral" }
};

export const BILLING_STATUS = {
  REQUESTED: { label: "Solicitada", tone: "info" },
  PREPARING: { label: "En preparación", tone: "warning" },
  ISSUED: { label: "Emitida", tone: "success" },
  CANCELLED: { label: "Cancelada", tone: "neutral" }
};
export const BILLING_TRANSITIONS = { REQUESTED: ["PREPARING", "CANCELLED"], PREPARING: ["ISSUED", "CANCELLED"], ISSUED: [], CANCELLED: [] };

export const BUDGET_STATUS = {
  DRAFT: { label: "Borrador", tone: "neutral" },
  APPROVED: { label: "Aprobado", tone: "success" },
  SUPERSEDED: { label: "Sustituido", tone: "neutral" }
};

export const EXPENSE_PAYMENT_STATUS = {
  UNPAID: { label: "Sin pagar", tone: "warning" },
  PARTIALLY_PAID: { label: "Pago parcial", tone: "warning" },
  PAID: { label: "Pagado", tone: "success" },
  NOT_APPLICABLE: { label: "Vía factura", tone: "neutral" }
};

export const CASH_SOURCES = {
  CUSTOMER_PAYMENT: "Cobro de cliente",
  SUPPLIER_INVOICE_PAYMENT: "Pago a proveedor",
  MANUAL_EXPENSE_PAYMENT: "Pago de gasto",
  PAYROLL_PAYMENT: "Pago de nómina"
};

export const COST_SOURCE = {
  FUEL_ISSUE: "Combustible",
  FLUID_APPLICATION: "Fluidos",
  FINANCE_MANUAL: "Gasto manual",
  MAINTENANCE: "Mantenimiento",
  PAYROLL_ALLOCATION: "Nómina"
};

/**
 * Categorías de costo sembradas por las migraciones 004 y 005, y OTHER_COST
 * utilizada en la documentación financiera. El backend no expone un
 * catálogo; si un código no existe, la API responde 400.
 */
export const COST_CATEGORY_OPTIONS = [
  { value: "FUEL", label: "Combustible (FUEL)" },
  { value: "DRILLING_FLUIDS", label: "Fluidos de perforación (DRILLING_FLUIDS)" },
  { value: "LABOR", label: "Mano de obra (LABOR)" },
  { value: "MAINTENANCE", label: "Mantenimiento (MAINTENANCE)" },
  { value: "OTHER_COST", label: "Otros gastos (OTHER_COST)" }
];

export const PAYMENT_METHODS = [
  { value: "TRANSFER", label: "Transferencia" },
  { value: "CASH", label: "Efectivo" },
  { value: "CHECK", label: "Cheque" },
  { value: "CARD", label: "Tarjeta" },
  { value: "DEPOSIT", label: "Depósito" }
];
export const PAYMENT_METHOD_LABEL = Object.fromEntries(PAYMENT_METHODS.map((m) => [m.value, m.label]));

export const SHIFTS = [
  { value: "DAY", label: "Diurno (DAY)" },
  { value: "NIGHT", label: "Nocturno (NIGHT)" },
  { value: "MIXED", label: "Mixto (MIXED)" }
];
export const SHIFT_LABEL = { DAY: "Diurno", NIGHT: "Nocturno", MIXED: "Mixto" };

export const INCIDENT_TYPES = [
  "Interrupción operativa",
  "Falla mecánica",
  "Pérdida de circulación",
  "Atrapamiento de herramienta",
  "Condición climática",
  "Falta de insumos",
  "Seguridad",
  "Otro"
];

export const ATTENDANCE_STATUS = {
  PRESENT: { label: "Asistencia", tone: "success" },
  ABSENCE_UNJUSTIFIED: { label: "Falta injustificada", tone: "danger" },
  ABSENCE_JUSTIFIED: { label: "Falta justificada", tone: "warning" },
  PERMISSION: { label: "Permiso", tone: "info" },
  REST_DAY: { label: "Descanso", tone: "neutral" },
  HOLIDAY: { label: "Día festivo", tone: "neutral" }
};

export function statusMeta(map, value) {
  return map[value] || { label: value || "—", tone: "neutral" };
}

export function optionsFrom(map) {
  return Object.entries(map).map(([value, meta]) => ({ value, label: typeof meta === "string" ? meta : meta.label }));
}

/** Traduce los códigos de categoría de costo conocidos. */
export const COST_CATEGORY_LABEL = {
  FUEL: "Combustible",
  DRILLING_FLUIDS: "Fluidos de perforación",
  LABOR: "Mano de obra",
  MAINTENANCE: "Mantenimiento",
  OTHER_COST: "Otros gastos",
  MACHINERY: "Maquinaria",
  SUPPLIERS: "Proveedores"
};
