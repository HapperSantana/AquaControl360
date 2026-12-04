import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import {
  calculateEffectiveHours,
  calculateIssueCost,
  calculateMetersDrilled,
  calculateWeightedAverageCost
} from "../utils/operations-rules.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
const dateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const optionalNumber = (max = 9999999999) => z.coerce.number().finite().min(0).max(max).nullable().optional();
const requiredPositive = (max = 9999999999) => z.coerce.number().finite().positive().max(max);
const optionalPositiveId = z.coerce.number().int().positive().safe().nullable().optional();
const dateOrNow = z.union([dateTimeSchema, z.literal("")]).optional();

const machineryStatuses = ["AVAILABLE", "ASSIGNED", "MAINTENANCE", "OUT_OF_SERVICE"];
const productTypes = ["FUEL", "DRILLING_FLUID", "MATERIAL", "SPARE_PART", "PUMP", "SOLAR_COMPONENT", "OTHER"];
const attendanceStatuses = ["PRESENT", "ABSENCE_UNJUSTIFIED", "ABSENCE_JUSTIFIED", "PERMISSION", "REST_DAY", "HOLIDAY"];
const workOrderTransitions = Object.freeze({
  PENDING: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["PAUSED", "COMPLETED"],
  PAUSED: ["IN_PROGRESS", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: []
});

const createMachinerySchema = z.object({
  assetCode: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(150),
  equipmentType: z.string().trim().min(2).max(80),
  brand: optionalText(100),
  model: optionalText(100),
  serialNumber: optionalText(100),
  declaredCapacityM: optionalNumber(100000),
  fuelType: optionalText(40),
  acquisitionDate: dateSchema.nullable().optional(),
  acquisitionCost: optionalNumber(999999999999.99)
}).strict();
const updateMachinerySchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  equipmentType: z.string().trim().min(2).max(80).optional(),
  brand: optionalText(100), model: optionalText(100), serialNumber: optionalText(100),
  declaredCapacityM: optionalNumber(100000), fuelType: optionalText(40),
  acquisitionDate: dateSchema.nullable().optional(), acquisitionCost: optionalNumber(999999999999.99),
  status: z.enum(machineryStatuses).optional()
}).strict().refine((v) => Object.keys(v).length > 0, "Debes enviar al menos un campo.");
const machineryFieldMap = {
  name: "name", equipmentType: "equipment_type", brand: "brand", model: "model",
  serialNumber: "serial_number", declaredCapacityM: "declared_capacity_m", fuelType: "fuel_type",
  acquisitionDate: "acquisition_date", acquisitionCost: "acquisition_cost", status: "status"
};

const employeeSchema = z.object({
  employeeNumber: z.string().trim().min(1).max(40),
  fullName: z.string().trim().min(2).max(150),
  jobTitle: z.string().trim().min(2).max(100),
  phone: optionalText(40),
  hireDate: dateSchema.nullable().optional(),
  weeklySalary: z.coerce.number().finite().min(0).max(9999999999.99)
}).strict();
const employeeUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(150).optional(),
  jobTitle: z.string().trim().min(2).max(100).optional(),
  phone: optionalText(40), hireDate: dateSchema.nullable().optional(),
  weeklySalary: z.coerce.number().finite().min(0).max(9999999999.99).optional(),
  isActive: z.boolean().optional()
}).strict().refine((v) => Object.keys(v).length > 0, "Debes enviar al menos un campo.");

const machineryAssignmentSchema = z.object({
  machineryId: idSchema,
  workOrderId: optionalPositiveId,
  assignedAt: dateTimeSchema.optional(),
  initialHourMeter: optionalNumber(999999999),
  notes: optionalText(4000)
}).strict();
const employeeAssignmentSchema = z.object({
  employeeId: idSchema,
  workOrderId: optionalPositiveId,
  assignedRole: optionalText(100),
  startDate: dateSchema,
  endDate: dateSchema.nullable().optional()
}).strict().superRefine((v, ctx) => {
  if (v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endDate"], message: "La fecha final no puede ser anterior a la fecha inicial." });
});
const closeEmployeeAssignmentSchema = z.object({ endDate: dateSchema }).strict();
const releaseMachinerySchema = z.object({ releasedAt: dateTimeSchema.optional(), finalHourMeter: optionalNumber(999999999), notes: optionalText(4000) }).strict();

const workOrderSchema = z.object({
  serviceId: idSchema,
  wellId: optionalPositiveId,
  title: z.string().trim().min(2).max(180),
  plannedStart: dateTimeSchema.nullable().optional(),
  plannedEnd: dateTimeSchema.nullable().optional(),
  assignedUserId: optionalPositiveId,
  notes: optionalText(12000)
}).strict().superRefine((v, ctx) => {
  if (v.plannedStart && v.plannedEnd && v.plannedEnd < v.plannedStart) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["plannedEnd"], message: "La fecha planeada de término no puede ser anterior al inicio." });
  }
});
const workOrderStatusSchema = z.object({ status: z.enum(["PENDING", "SCHEDULED", "IN_PROGRESS", "PAUSED", "COMPLETED", "CANCELLED"]) }).strict();

const drillingLogSchema = z.object({
  workOrderId: idSchema,
  wellId: idSchema,
  machineryId: idSchema,
  methodId: idSchema,
  supervisorEmployeeId: optionalPositiveId,
  logDate: dateSchema,
  shiftCode: z.string().trim().min(1).max(20).default("DAY"),
  depthStartM: z.coerce.number().finite().min(0).max(100000),
  depthEndM: z.coerce.number().finite().min(0).max(100000),
  startTime: timeSchema.optional(),
  endTime: timeSchema.optional(),
  downtimeHours: z.coerce.number().finite().min(0).max(24).default(0),
  downtimeReason: optionalText(4000),
  notes: optionalText(12000)
}).strict().superRefine((v, ctx) => {
  if ((v.startTime && !v.endTime) || (!v.startTime && v.endTime)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endTime"], message: "Debes enviar hora inicial y final juntas." });
  }
  if (v.depthEndM < v.depthStartM) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["depthEndM"], message: "La profundidad final no puede ser menor a la inicial." });
  }
});
const incidentSchema = z.object({
  incidentType: z.string().trim().min(2).max(80),
  description: z.string().trim().min(3).max(12000),
  startedAt: dateTimeSchema.nullable().optional(),
  endedAt: dateTimeSchema.nullable().optional(),
  resolution: optionalText(12000)
}).strict().superRefine((v, ctx) => {
  if (v.startedAt && v.endedAt && v.endedAt < v.startedAt) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endedAt"], message: "La finalización no puede ser anterior al inicio." });
  }
});

const productSchema = z.object({
  sku: z.string().trim().min(1).max(60),
  name: z.string().trim().min(2).max(180),
  productType: z.enum(productTypes),
  unitOfMeasure: z.string().trim().min(1).max(30),
  minimumStock: optionalNumber(999999999),
  openingAverageCost: optionalNumber(999999999.9999)
}).strict();
const receiptSchema = z.object({
  productId: idSchema,
  supplierId: optionalPositiveId,
  movementAt: dateOrNow,
  quantity: requiredPositive(999999999),
  unitCost: z.coerce.number().finite().positive().max(999999999.9999),
  storageLocation: optionalText(100), reference: optionalText(100), notes: optionalText(12000)
}).strict();
const fuelIssueSchema = z.object({
  productId: idSchema,
  wellId: optionalPositiveId,
  workOrderId: optionalPositiveId,
  machineryId: idSchema,
  liters: requiredPositive(999999999),
  hourMeterReading: optionalNumber(999999999),
  measurementMethod: z.enum(["MEASURED", "ESTIMATED"]).default("MEASURED"),
  responsibleEmployeeId: optionalPositiveId,
  movementAt: dateOrNow,
  reference: optionalText(100), notes: optionalText(12000)
}).strict();
const fluidApplicationSchema = z.object({
  productId: idSchema,
  // El pozo es obligatorio: la ruta lo valida y lo persiste en
  // inventory_movements, fluid_applications y project_cost_entries.
  wellId: idSchema,
  workOrderId: optionalPositiveId,
  quantity: requiredPositive(999999999),
  applicationDepthM: optionalNumber(100000),
  responsibleEmployeeId: optionalPositiveId,
  movementAt: dateOrNow,
  storageLocation: optionalText(100), reference: optionalText(100),
  applicationNotes: optionalText(12000)
}).strict();
const attendanceSchema = z.object({
  employeeId: idSchema,
  workOrderId: optionalPositiveId,
  attendanceDate: dateSchema,
  shiftCode: z.string().trim().min(1).max(20).default("DAY"),
  status: z.enum(attendanceStatuses),
  scheduledStart: timeSchema.optional(), scheduledEnd: timeSchema.optional(),
  actualStart: timeSchema.optional(), actualEnd: timeSchema.optional(),
  workedHours: z.coerce.number().finite().min(0).max(24).default(0),
  notes: optionalText(4000)
}).strict().superRefine((v, ctx) => {
  if ((v.actualStart && !v.actualEnd) || (!v.actualStart && v.actualEnd)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["actualEnd"], message: "Debes proporcionar hora inicial y final juntas." });
  }
  if ((v.scheduledStart && !v.scheduledEnd) || (!v.scheduledStart && v.scheduledEnd)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scheduledEnd"], message: "Debes proporcionar horario programado completo." });
  }
});

function currentYearMexico() {
  return new Intl.DateTimeFormat("en", { timeZone: "America/Mexico_City", year: "numeric" }).format(new Date());
}
function todayMexico() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
}
function normalizeDateTime(value) {
  if (!value) return null;
  const normalized = value.replace("T", " ");
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized;
}
function normalizeTime(value) {
  if (!value) return null;
  return value.length === 5 ? `${value}:00` : value;
}
function roundMoney(value) { return Number(Number(value).toFixed(2)); }
function duplicate(error) { return error?.code === "ER_DUP_ENTRY"; }

async function ensureProject(executor, projectId, lock = false) {
  const [rows] = await executor.execute(
    `SELECT id, status FROM projects WHERE id = ? LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [projectId]
  );
  return rows[0] || null;
}
async function ensureWellInProject(executor, wellId, projectId, lock = false) {
  const [rows] = await executor.execute(
    `SELECT id, status, actual_depth_m AS actualDepthM FROM wells
     WHERE id = ? AND project_id = ? LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [wellId, projectId]
  );
  return rows[0] || null;
}
async function ensureWorkOrder(executor, workOrderId, projectId, wellId = null, lock = false) {
  const [rows] = await executor.execute(
    `SELECT id, project_id AS projectId, well_id AS wellId, status
     FROM work_orders WHERE id = ? AND project_id = ? LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [workOrderId, projectId]
  );
  const row = rows[0];
  if (!row) return null;
  if (wellId != null && row.wellId != null && Number(row.wellId) !== Number(wellId)) return null;
  return row;
}
async function ensureActiveEmployee(executor, employeeId, lock = false) {
  if (employeeId == null) return true;
  const [rows] = await executor.execute(
    `SELECT id FROM employees WHERE id = ? AND is_active = TRUE LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [employeeId]
  );
  return rows.length > 0;
}
async function ensureActiveMachineryAssignment(executor, machineryId, projectId, workOrderId = null) {
  const [rows] = await executor.execute(
    `SELECT id FROM machinery_assignments
     WHERE machinery_id = ? AND project_id = ? AND released_at IS NULL
       AND (? IS NULL OR work_order_id IS NULL OR work_order_id = ?)
     ORDER BY assigned_at DESC LIMIT 1`,
    [machineryId, projectId, workOrderId, workOrderId]
  );
  return rows[0] || null;
}
async function getInventoryBalance(executor, productId) {
  const [rows] = await executor.execute(
    `SELECT COALESCE(SUM(CASE
       WHEN movement_type IN ('PURCHASE_IN','RETURN_IN','ADJUSTMENT_IN','TRANSFER_IN') THEN quantity
       WHEN movement_type IN ('ISSUE_OUT','ADJUSTMENT_OUT','TRANSFER_OUT') THEN -quantity
       ELSE 0 END), 0) AS balance
     FROM inventory_movements WHERE product_id = ?`, [productId]
  );
  return Number(rows[0]?.balance || 0);
}
async function getCostCategory(executor, code) {
  const [rows] = await executor.execute("SELECT id FROM cost_categories WHERE code = ? AND is_active = TRUE LIMIT 1", [code]);
  return rows[0]?.id || null;
}
async function ensureAssignedEmployee(executor, employeeId, projectId, date) {
  const [rows] = await executor.execute(
    `SELECT id FROM employee_assignments
     WHERE employee_id = ? AND project_id = ? AND start_date <= ?
       AND (end_date IS NULL OR end_date >= ?)
     LIMIT 1`, [employeeId, projectId, date, date]
  );
  return rows.length > 0;
}

// -----------------------------------------------------------------------------
// Maquinaria, personal y catálogos
// -----------------------------------------------------------------------------
router.get("/machinery", requirePermission("machinery.read"), async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, asset_code AS assetCode, name, equipment_type AS equipmentType,
              brand, model, serial_number AS serialNumber,
              declared_capacity_m AS declaredCapacityM, fuel_type AS fuelType,
              acquisition_date AS acquisitionDate, acquisition_cost AS acquisitionCost,
              status, created_at AS createdAt, updated_at AS updatedAt
       FROM machinery ORDER BY name, id`
    );
    return res.json({ ok: true, machinery: rows });
  } catch (error) { return next(error); }
});

router.post("/machinery", requirePermission("machinery.manage"), async (req, res, next) => {
  const parsed = createMachinerySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de maquinaria inválidos.", errors: parsed.error.flatten() });
  const v = parsed.data;
  try {
    const [result] = await pool.execute(
      `INSERT INTO machinery (asset_code, name, equipment_type, brand, model, serial_number,
        declared_capacity_m, fuel_type, acquisition_date, acquisition_cost)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [v.assetCode, v.name, v.equipmentType, v.brand ?? null, v.model ?? null, v.serialNumber ?? null,
       v.declaredCapacityM ?? null, v.fuelType ?? null, v.acquisitionDate ?? null, v.acquisitionCost ?? null]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "machinery", entityId: result.insertId, action: "CREATE", newValues: v, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Maquinaria registrada.", machineryId: result.insertId });
  } catch (error) {
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "El código de activo o número de serie ya está registrado." });
    return next(error);
  }
});

router.patch("/machinery/:id", requirePermission("machinery.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = updateMachinerySchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o datos de maquinaria inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const entries = Object.entries(parsed.data);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [oldRows] = await connection.execute("SELECT * FROM machinery WHERE id = ? LIMIT 1 FOR UPDATE", [id.data]);
    if (!oldRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Maquinaria no encontrada." }); }
    const old = oldRows[0];
    if (parsed.data.status && parsed.data.status !== old.status) {
      const [active] = await connection.execute("SELECT id FROM machinery_assignments WHERE machinery_id = ? AND released_at IS NULL LIMIT 1", [id.data]);
      if (active.length && parsed.data.status !== "ASSIGNED") {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "Libera la asignación vigente antes de cambiar el estado de la maquinaria." });
      }
      if (!active.length && parsed.data.status === "ASSIGNED") {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "El estado ASSIGNED solo se establece mediante una asignación de proyecto." });
      }
    }
    const fields = entries.map(([key]) => machineryFieldMap[key]);
    const values = entries.map(([, value]) => value === "" ? null : value);
    await connection.execute(`UPDATE machinery SET ${fields.map((f) => `\`${f}\` = ?`).join(", ")} WHERE id = ?`, [...values, id.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "machinery", entityId: id.data, action: "UPDATE", oldValues: Object.fromEntries(entries.map(([key]) => [key, old[machineryFieldMap[key]]])), newValues: parsed.data, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Maquinaria actualizada." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.get("/drilling-methods", requirePermission("operations.read"), async (_req, res, next) => {
  try {
    const [rows] = await pool.execute("SELECT id, code, name, description FROM drilling_methods WHERE is_active = TRUE ORDER BY name");
    return res.json({ ok: true, methods: rows });
  } catch (error) { return next(error); }
});

router.get("/employees", requirePermission("operations.read"), async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, employee_number AS employeeNumber, full_name AS fullName,
              job_title AS jobTitle, phone, hire_date AS hireDate,
              weekly_salary AS weeklySalary, is_active AS isActive
       FROM employees WHERE (? = 'ALL' OR is_active = TRUE) ORDER BY full_name`,
      [req.query.status === "ALL" ? "ALL" : "ACTIVE"]
    );
    return res.json({ ok: true, employees: rows });
  } catch (error) { return next(error); }
});

router.post("/employees", requirePermission("employees.manage"), async (req, res, next) => {
  const parsed = employeeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de empleado inválidos.", errors: parsed.error.flatten() });
  const v = parsed.data;
  try {
    const [result] = await pool.execute(
      `INSERT INTO employees (employee_number, full_name, job_title, phone, hire_date, weekly_salary)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [v.employeeNumber, v.fullName, v.jobTitle, v.phone ?? null, v.hireDate ?? null, v.weeklySalary]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "employees", entityId: result.insertId, action: "CREATE", newValues: { ...v, weeklySalary: Number(v.weeklySalary) }, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Empleado registrado.", employeeId: result.insertId });
  } catch (error) {
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "El número de empleado ya existe." });
    return next(error);
  }
});

router.patch("/employees/:id", requirePermission("employees.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = employeeUpdateSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o datos de empleado inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const map = { fullName: "full_name", jobTitle: "job_title", phone: "phone", hireDate: "hire_date", weeklySalary: "weekly_salary", isActive: "is_active" };
  const entries = Object.entries(parsed.data);
  try {
    const [oldRows] = await pool.execute("SELECT * FROM employees WHERE id = ? LIMIT 1", [id.data]);
    if (!oldRows.length) return res.status(404).json({ ok: false, message: "Empleado no encontrado." });
    const old = oldRows[0];
    await pool.execute(`UPDATE employees SET ${entries.map(([key]) => `\`${map[key]}\` = ?`).join(", ")} WHERE id = ?`, [...entries.map(([, value]) => value), id.data]);
    await writeAudit(pool, { userId: req.auth.userId, entityName: "employees", entityId: id.data, action: "UPDATE", oldValues: Object.fromEntries(entries.map(([key]) => [key, old[map[key]]])), newValues: parsed.data, ipAddress: req.ip });
    return res.json({ ok: true, message: "Empleado actualizado." });
  } catch (error) { return next(error); }
});

// -----------------------------------------------------------------------------
// Órdenes de trabajo: permiten registrar trabajos incluso para proyectos que
// fueron creados directamente y no nacieron de una cotización.
// -----------------------------------------------------------------------------
router.get("/projects/:projectId/work-orders", requirePermission("operations.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT wo.id, wo.project_id AS projectId, wo.well_id AS wellId,
              wo.service_id AS serviceId, sc.code AS serviceCode, sc.name AS serviceName,
              wo.work_order_number AS workOrderNumber, wo.title, wo.status,
              wo.planned_start AS plannedStart, wo.actual_start AS actualStart,
              wo.planned_end AS plannedEnd, wo.actual_end AS actualEnd,
              wo.assigned_user_id AS assignedUserId, wo.notes,
              wo.created_at AS createdAt, wo.updated_at AS updatedAt
       FROM work_orders wo INNER JOIN service_catalog sc ON sc.id = wo.service_id
       WHERE wo.project_id = ? ORDER BY wo.id DESC`, [projectId.data]
    );
    return res.json({ ok: true, workOrders: rows });
  } catch (error) { return next(error); }
});

router.post("/projects/:projectId/work-orders", requirePermission("operations.work_orders.manage"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = workOrderSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Proyecto o datos de orden inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const project = await ensureProject(connection, projectId.data, true);
    if (!project) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    const [serviceRows] = await connection.execute("SELECT id FROM service_catalog WHERE id = ? AND is_active = TRUE LIMIT 1", [v.serviceId]);
    if (!serviceRows.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El servicio no existe o está inactivo." }); }
    if (v.wellId != null && !(await ensureWellInProject(connection, v.wellId, projectId.data, true))) {
      await connection.rollback(); return res.status(400).json({ ok: false, message: "El pozo no pertenece al proyecto indicado." });
    }
    if (v.assignedUserId != null) {
      const [userRows] = await connection.execute("SELECT id FROM users WHERE id = ? AND is_active = TRUE LIMIT 1", [v.assignedUserId]);
      if (!userRows.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El usuario asignado no existe o está inactivo." }); }
    }
    const year = currentYearMexico();
    // El proyecto se bloquea al inicio de la transacción, por lo que el folio
    // secuencial se genera de forma serializada dentro de ese proyecto.
    const [seqRows] = await connection.execute(
      "SELECT COUNT(*) AS total FROM work_orders WHERE project_id = ?", [projectId.data]
    );
    const number = Number(seqRows[0].total) + 1;
    const workOrderNumber = `OT-${year}-${projectId.data}-${String(number).padStart(4, "0")}`;
    const [result] = await connection.execute(
      `INSERT INTO work_orders (project_id, well_id, service_id, work_order_number, title,
        planned_start, planned_end, assigned_user_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [projectId.data, v.wellId ?? null, v.serviceId, workOrderNumber, v.title,
       normalizeDateTime(v.plannedStart), normalizeDateTime(v.plannedEnd), v.assignedUserId ?? null, v.notes ?? null]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "work_orders", entityId: result.insertId, action: "CREATE", newValues: { ...v, workOrderNumber }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Orden de trabajo creada.", workOrderId: result.insertId, workOrderNumber, status: "PENDING" });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "No se pudo generar un folio único; vuelve a intentarlo." });
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/work-orders/:id/status", requirePermission("operations.work_orders.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = workOrderStatusSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado de orden inválido." });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, status FROM work_orders WHERE id = ? LIMIT 1 FOR UPDATE", [id.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Orden de trabajo no encontrada." }); }
    const previous = rows[0].status;
    const nextStatus = parsed.data.status;
    if (!(workOrderTransitions[previous] || []).includes(nextStatus)) {
      await connection.rollback(); return res.status(409).json({ ok: false, message: `Transición no permitida: ${previous} -> ${nextStatus}.` });
    }
    const actualStart = nextStatus === "IN_PROGRESS" ? "COALESCE(actual_start, CURRENT_TIMESTAMP)" : "actual_start";
    const actualEnd = nextStatus === "COMPLETED" || nextStatus === "CANCELLED" ? "CURRENT_TIMESTAMP" : "actual_end";
    await connection.execute(`UPDATE work_orders SET status = ?, actual_start = ${actualStart}, actual_end = ${actualEnd} WHERE id = ?`, [nextStatus, id.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "work_orders", entityId: id.data, action: "STATUS_CHANGED", oldValues: { status: previous }, newValues: { status: nextStatus }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Estado de orden actualizado.", workOrderId: id.data, status: nextStatus });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

// Asignar un pozo a una orden de trabajo existente
router.patch(
  "/work-orders/:id/well",
  requirePermission("operations.work_orders.manage"),
  async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);

    const parsed = z.object({
      wellId: idSchema
    }).strict().safeParse(req.body);

    if (!id.success || !parsed.success) {
      return res.status(400).json({
        ok: false,
        message: "Identificador o pozo inválido."
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [rows] = await connection.execute(
        `SELECT id, project_id AS projectId, well_id AS wellId, status
         FROM work_orders
         WHERE id = ?
         LIMIT 1 FOR UPDATE`,
        [id.data]
      );

      const order = rows[0];

      if (!order) {
        await connection.rollback();
        return res.status(404).json({
          ok: false,
          message: "Orden de trabajo no encontrada."
        });
      }

      if (order.status !== "PENDING") {
        await connection.rollback();
        return res.status(409).json({
          ok: false,
          message: "Solo se pueden asignar pozos a órdenes PENDING."
        });
      }

      const validWell = await ensureWellInProject(
        connection,
        parsed.data.wellId,
        order.projectId,
        true
      );

      if (!validWell) {
        await connection.rollback();
        return res.status(400).json({
          ok: false,
          message: "El pozo no pertenece al proyecto de la orden."
        });
      }

      await connection.execute(
        "UPDATE work_orders SET well_id = ? WHERE id = ?",
        [parsed.data.wellId, id.data]
      );

      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "work_orders",
        entityId: id.data,
        action: "ASSIGN_WELL",
        oldValues: { wellId: order.wellId },
        newValues: { wellId: parsed.data.wellId },
        ipAddress: req.ip
      });

      await connection.commit();

      return res.json({
        ok: true,
        message: "Pozo asignado a la orden de trabajo.",
        workOrderId: id.data,
        wellId: parsed.data.wellId
      });

    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

// -----------------------------------------------------------------------------
// Asignaciones de maquinaria y personal
// -----------------------------------------------------------------------------
router.get("/projects/:projectId/assignments", requirePermission("operations.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [machineryRows] = await pool.execute(
      `SELECT ma.id, ma.machinery_id AS machineryId, m.asset_code AS assetCode,
              m.name AS machineryName, ma.project_id AS projectId, ma.work_order_id AS workOrderId,
              ma.assigned_at AS assignedAt, ma.released_at AS releasedAt,
              ma.initial_hour_meter AS initialHourMeter, ma.final_hour_meter AS finalHourMeter,
              ma.notes
       FROM machinery_assignments ma INNER JOIN machinery m ON m.id = ma.machinery_id
       WHERE ma.project_id = ? ORDER BY ma.assigned_at DESC`, [projectId.data]
    );
    const [employeeRows] = await pool.execute(
      `SELECT ea.id, ea.employee_id AS employeeId, e.employee_number AS employeeNumber,
              e.full_name AS employeeName, ea.project_id AS projectId, ea.work_order_id AS workOrderId,
              ea.assigned_role AS assignedRole, ea.start_date AS startDate, ea.end_date AS endDate
       FROM employee_assignments ea INNER JOIN employees e ON e.id = ea.employee_id
       WHERE ea.project_id = ? ORDER BY ea.start_date DESC`, [projectId.data]
    );
    return res.json({ ok: true, machineryAssignments: machineryRows, employeeAssignments: employeeRows });
  } catch (error) { return next(error); }
});

router.post("/projects/:projectId/machinery-assignments", requirePermission("machinery.assign"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = machineryAssignmentSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Proyecto o asignación inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    if (!(await ensureProject(connection, projectId.data, true))) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    const [machineRows] = await connection.execute("SELECT id, status FROM machinery WHERE id = ? LIMIT 1 FOR UPDATE", [v.machineryId]);
    if (!machineRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Maquinaria no encontrada." }); }
    if (["MAINTENANCE", "OUT_OF_SERVICE"].includes(machineRows[0].status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "La maquinaria no está disponible para asignación." }); }
    const [active] = await connection.execute("SELECT id FROM machinery_assignments WHERE machinery_id = ? AND released_at IS NULL LIMIT 1 FOR UPDATE", [v.machineryId]);
    if (active.length) { await connection.rollback(); return res.status(409).json({ ok: false, message: "La maquinaria ya tiene una asignación vigente." }); }
    if (v.workOrderId != null && !(await ensureWorkOrder(connection, v.workOrderId, projectId.data, null, true))) { await connection.rollback(); return res.status(400).json({ ok: false, message: "La orden de trabajo no pertenece al proyecto." }); }
    const assignedAt = normalizeDateTime(v.assignedAt) || new Date().toISOString().slice(0, 19).replace("T", " ");
    const [result] = await connection.execute(
      `INSERT INTO machinery_assignments (machinery_id, project_id, work_order_id, assigned_at, initial_hour_meter, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [v.machineryId, projectId.data, v.workOrderId ?? null, assignedAt, v.initialHourMeter ?? null, v.notes ?? null]
    );
    await connection.execute("UPDATE machinery SET status = 'ASSIGNED' WHERE id = ?", [v.machineryId]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "machinery_assignments", entityId: result.insertId, action: "CREATE", newValues: { ...v, projectId: projectId.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Maquinaria asignada al proyecto.", assignmentId: result.insertId });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/machinery-assignments/:id/release", requirePermission("machinery.assign"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = releaseMachinerySchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de liberación inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT ma.*, m.status AS machineryStatus FROM machinery_assignments ma
       INNER JOIN machinery m ON m.id = ma.machinery_id WHERE ma.id = ? LIMIT 1 FOR UPDATE`, [id.data]
    );
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Asignación no encontrada." }); }
    const assignment = rows[0];
    if (assignment.released_at) { await connection.rollback(); return res.status(409).json({ ok: false, message: "La asignación ya fue liberada." }); }
    const finalMeter = parsed.data.finalHourMeter;
    if (finalMeter != null && assignment.initial_hour_meter != null && Number(finalMeter) < Number(assignment.initial_hour_meter)) {
      await connection.rollback(); return res.status(400).json({ ok: false, message: "El horómetro final no puede ser menor al inicial." });
    }
    await connection.execute(
      "UPDATE machinery_assignments SET released_at = COALESCE(?, CURRENT_TIMESTAMP), final_hour_meter = ?, notes = COALESCE(?, notes) WHERE id = ?",
      [normalizeDateTime(parsed.data.releasedAt), finalMeter ?? null, parsed.data.notes ?? null, id.data]
    );
    await connection.execute("UPDATE machinery SET status = 'AVAILABLE' WHERE id = ?", [assignment.machinery_id]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "machinery_assignments", entityId: id.data, action: "RELEASE", oldValues: { releasedAt: null }, newValues: parsed.data, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Maquinaria liberada del proyecto." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.post("/projects/:projectId/employee-assignments", requirePermission("employees.assign"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = employeeAssignmentSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de asignación de empleado inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    if (!(await ensureProject(connection, projectId.data, true))) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    if (!(await ensureActiveEmployee(connection, v.employeeId, true))) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Empleado inexistente o inactivo." }); }
    if (v.workOrderId != null && !(await ensureWorkOrder(connection, v.workOrderId, projectId.data, null, true))) { await connection.rollback(); return res.status(400).json({ ok: false, message: "La orden de trabajo no pertenece al proyecto." }); }
    const endDate = v.endDate ?? "9999-12-31";
    const [overlaps] = await connection.execute(
      `SELECT id FROM employee_assignments WHERE employee_id = ?
       AND start_date <= ? AND COALESCE(end_date, '9999-12-31') >= ? LIMIT 1 FOR UPDATE`,
      [v.employeeId, endDate, v.startDate]
    );
    if (overlaps.length) { await connection.rollback(); return res.status(409).json({ ok: false, message: "El empleado ya tiene una asignación que se traslapa con ese periodo." }); }
    const [result] = await connection.execute(
      `INSERT INTO employee_assignments (employee_id, project_id, work_order_id, assigned_role, start_date, end_date)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [v.employeeId, projectId.data, v.workOrderId ?? null, v.assignedRole ?? null, v.startDate, v.endDate ?? null]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "employee_assignments", entityId: result.insertId, action: "CREATE", newValues: { ...v, projectId: projectId.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Empleado asignado al proyecto.", assignmentId: result.insertId });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/employee-assignments/:id/close", requirePermission("employees.assign"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = closeEmployeeAssignmentSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos para cerrar asignación inválidos." });
  try {
    const [rows] = await pool.execute("SELECT id, start_date AS startDate, end_date AS endDate FROM employee_assignments WHERE id = ? LIMIT 1", [id.data]);
    if (!rows.length) return res.status(404).json({ ok: false, message: "Asignación no encontrada." });
    if (rows[0].endDate) return res.status(409).json({ ok: false, message: "La asignación ya está cerrada." });
    if (parsed.data.endDate < String(rows[0].startDate).slice(0, 10)) return res.status(400).json({ ok: false, message: "La fecha de cierre no puede ser anterior al inicio." });
    await pool.execute("UPDATE employee_assignments SET end_date = ? WHERE id = ?", [parsed.data.endDate, id.data]);
    await writeAudit(pool, { userId: req.auth.userId, entityName: "employee_assignments", entityId: id.data, action: "CLOSE", oldValues: { endDate: null }, newValues: parsed.data, ipAddress: req.ip });
    return res.json({ ok: true, message: "Asignación de empleado cerrada." });
  } catch (error) { return next(error); }
});

// -----------------------------------------------------------------------------
// Bitácoras de perforación e incidentes
// -----------------------------------------------------------------------------
router.get("/projects/:projectId/drilling-logs", requirePermission("drilling_logs.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT dl.id, dl.work_order_id AS workOrderId, wo.work_order_number AS workOrderNumber,
              dl.well_id AS wellId, w.well_code AS wellCode,
              dl.machinery_id AS machineryId, m.name AS machineryName,
              dl.method_id AS methodId, dm.name AS drillingMethod,
              dl.supervisor_employee_id AS supervisorEmployeeId, e.full_name AS supervisorName,
              dl.log_date AS logDate, dl.shift_code AS shiftCode,
              dl.depth_start_m AS depthStartM, dl.depth_end_m AS depthEndM,
              dl.meters_drilled AS metersDrilled, dl.start_time AS startTime, dl.end_time AS endTime,
              dl.effective_hours AS effectiveHours, dl.downtime_hours AS downtimeHours,
              dl.downtime_reason AS downtimeReason, dl.notes,
              dl.created_at AS createdAt
       FROM drilling_logs dl INNER JOIN work_orders wo ON wo.id = dl.work_order_id
       INNER JOIN wells w ON w.id = dl.well_id INNER JOIN machinery m ON m.id = dl.machinery_id
       INNER JOIN drilling_methods dm ON dm.id = dl.method_id
       LEFT JOIN employees e ON e.id = dl.supervisor_employee_id
       WHERE wo.project_id = ? ORDER BY dl.log_date DESC, dl.id DESC`, [projectId.data]
    );
    return res.json({ ok: true, drillingLogs: rows });
  } catch (error) { return next(error); }
});

router.post("/projects/:projectId/drilling-logs", requirePermission("drilling_logs.create"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = drillingLogSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Proyecto o bitácora inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  let metersDrilled;
  let effectiveHours = null;
  try {
    metersDrilled = calculateMetersDrilled(v.depthStartM, v.depthEndM);
    if (v.startTime && v.endTime) effectiveHours = calculateEffectiveHours(v.startTime, v.endTime, v.downtimeHours);
  } catch (error) { return res.status(400).json({ ok: false, message: error.message }); }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const project = await ensureProject(connection, projectId.data, true);
    if (!project) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    if (project.status !== "IN_PROGRESS") { await connection.rollback(); return res.status(409).json({ ok: false, message: "El proyecto debe estar en IN_PROGRESS para registrar perforación." }); }
    const well = await ensureWellInProject(connection, v.wellId, projectId.data, true);
    if (!well) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El pozo no pertenece al proyecto." }); }
    if (well.status !== "DRILLING") { await connection.rollback(); return res.status(409).json({ ok: false, message: "El pozo debe estar en estado DRILLING para registrar una bitácora." }); }
    const workOrder = await ensureWorkOrder(connection, v.workOrderId, projectId.data, v.wellId, true);
    if (!workOrder) { await connection.rollback(); return res.status(400).json({ ok: false, message: "La orden de trabajo no pertenece al proyecto o al pozo." }); }
    if (workOrder.status !== "IN_PROGRESS") { await connection.rollback(); return res.status(409).json({ ok: false, message: "La orden de trabajo debe estar en IN_PROGRESS." }); }
    const [machineRows] = await connection.execute("SELECT id, status FROM machinery WHERE id = ? LIMIT 1 FOR UPDATE", [v.machineryId]);
    if (!machineRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Maquinaria no encontrada." }); }
    if (!(await ensureActiveMachineryAssignment(connection, v.machineryId, projectId.data, v.workOrderId))) { await connection.rollback(); return res.status(409).json({ ok: false, message: "La maquinaria debe tener una asignación activa al proyecto." }); }
    const [methodRows] = await connection.execute("SELECT id FROM drilling_methods WHERE id = ? AND is_active = TRUE LIMIT 1", [v.methodId]);
    if (!methodRows.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "Método de perforación inexistente o inactivo." }); }
    if (v.supervisorEmployeeId != null) {
      if (!(await ensureActiveEmployee(connection, v.supervisorEmployeeId, true))) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El supervisor no existe o está inactivo." }); }
      if (!(await ensureAssignedEmployee(connection, v.supervisorEmployeeId, projectId.data, v.logDate))) { await connection.rollback(); return res.status(409).json({ ok: false, message: "El supervisor no tiene una asignación vigente para la fecha de la bitácora." }); }
    }
    const [previousLogs] = await connection.execute(
      `SELECT log_date AS logDate, depth_end_m AS depthEndM FROM drilling_logs
       WHERE well_id = ? AND log_date <= ? ORDER BY log_date DESC, id DESC LIMIT 1 FOR UPDATE`,
      [v.wellId, v.logDate]
    );
    const expectedStartDepth = previousLogs.length ? Number(previousLogs[0].depthEndM) : Number(well.actualDepthM || 0);
    if (Math.abs(expectedStartDepth - v.depthStartM) > 0.01) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: `La profundidad inicial debe continuar desde ${expectedStartDepth.toFixed(2)} m, según la profundidad registrada del pozo.` });
    }
    const [result] = await connection.execute(
      `INSERT INTO drilling_logs (work_order_id, well_id, machinery_id, method_id, supervisor_employee_id,
        log_date, shift_code, depth_start_m, depth_end_m, meters_drilled, start_time, end_time,
        effective_hours, downtime_hours, downtime_reason, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [v.workOrderId, v.wellId, v.machineryId, v.methodId, v.supervisorEmployeeId ?? null,
       v.logDate, v.shiftCode, v.depthStartM, v.depthEndM, metersDrilled,
       normalizeTime(v.startTime), normalizeTime(v.endTime), effectiveHours, v.downtimeHours,
       v.downtimeReason ?? null, v.notes ?? null, req.auth.userId]
    );
    await connection.execute("UPDATE wells SET actual_depth_m = GREATEST(COALESCE(actual_depth_m, 0), ?) WHERE id = ?", [v.depthEndM, v.wellId]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "drilling_logs", entityId: result.insertId, action: "CREATE", newValues: { ...v, metersDrilled, effectiveHours }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Bitácora diaria registrada.", drillingLogId: result.insertId, metersDrilled, effectiveHours });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "Ya existe una bitácora para esa orden, pozo, fecha y turno." });
    return next(error);
  } finally { connection?.release(); }
});

router.post("/drilling-logs/:id/incidents", requirePermission("drilling_logs.create"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = incidentSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o incidente inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  try {
    const [logRows] = await pool.execute("SELECT id FROM drilling_logs WHERE id = ? LIMIT 1", [id.data]);
    if (!logRows.length) return res.status(404).json({ ok: false, message: "Bitácora no encontrada." });
    const [result] = await pool.execute(
      `INSERT INTO drilling_incidents (drilling_log_id, incident_type, description, started_at, ended_at, resolution)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id.data, v.incidentType, v.description, normalizeDateTime(v.startedAt), normalizeDateTime(v.endedAt), v.resolution ?? null]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "drilling_incidents", entityId: result.insertId, action: "CREATE", newValues: { ...v, drillingLogId: id.data }, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Incidente registrado.", incidentId: result.insertId });
  } catch (error) { return next(error); }
});

router.get("/drilling-logs/:id/incidents", requirePermission("drilling_logs.read"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ ok: false, message: "Identificador de bitácora inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT id, drilling_log_id AS drillingLogId, incident_type AS incidentType,
              description, started_at AS startedAt, ended_at AS endedAt,
              resolution, created_at AS createdAt
       FROM drilling_incidents WHERE drilling_log_id = ? ORDER BY id`, [id.data]
    );
    return res.json({ ok: true, incidents: rows });
  } catch (error) { return next(error); }
});

// -----------------------------------------------------------------------------
// Inventario de combustible y fluidos. Las compras aumentan existencias; el
// costo del proyecto se reconoce al emitir/consumir el producto para el pozo.
// -----------------------------------------------------------------------------
router.get("/inventory/products", requirePermission("inventory.read"), async (req, res, next) => {
  const type = req.query.type ? String(req.query.type) : "ALL";
  if (type !== "ALL" && !productTypes.includes(type)) return res.status(400).json({ ok: false, message: "Tipo de producto inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT p.id, p.sku, p.name, p.product_type AS productType,
              p.unit_of_measure AS unitOfMeasure, p.minimum_stock AS minimumStock,
              p.average_cost AS averageCost, p.is_active AS isActive,
              COALESCE(SUM(CASE
                WHEN im.movement_type IN ('PURCHASE_IN','RETURN_IN','ADJUSTMENT_IN','TRANSFER_IN') THEN im.quantity
                WHEN im.movement_type IN ('ISSUE_OUT','ADJUSTMENT_OUT','TRANSFER_OUT') THEN -im.quantity
                ELSE 0 END), 0) AS currentStock
       FROM inventory_products p LEFT JOIN inventory_movements im ON im.product_id = p.id
       WHERE p.is_active = TRUE AND (? = 'ALL' OR p.product_type = ?)
       GROUP BY p.id ORDER BY p.product_type, p.name`, [type, type]
    );
    return res.json({ ok: true, products: rows });
  } catch (error) { return next(error); }
});

router.post("/inventory/products", requirePermission("inventory.manage"), async (req, res, next) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Producto inválido.", errors: parsed.error.flatten() });
  const v = parsed.data;
  try {
    const [result] = await pool.execute(
      `INSERT INTO inventory_products (sku, name, product_type, unit_of_measure, minimum_stock, average_cost)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [v.sku, v.name, v.productType, v.unitOfMeasure, v.minimumStock ?? 0, v.openingAverageCost ?? 0]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "inventory_products", entityId: result.insertId, action: "CREATE", newValues: v, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Producto registrado.", productId: result.insertId });
  } catch (error) {
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "El SKU ya existe." });
    return next(error);
  }
});

router.post("/inventory/receipts", requirePermission("inventory.manage"), async (req, res, next) => {
  const parsed = receiptSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de entrada de inventario inválidos.", errors: parsed.error.flatten() });
  const v = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [productRows] = await connection.execute("SELECT * FROM inventory_products WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE", [v.productId]);
    if (!productRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Producto no encontrado o inactivo." }); }
    if (v.supplierId != null) {
      const [supplierRows] = await connection.execute("SELECT id FROM suppliers WHERE id = ? AND is_active = TRUE LIMIT 1", [v.supplierId]);
      if (!supplierRows.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "Proveedor inexistente o inactivo." }); }
    }
    const product = productRows[0];
    const currentStock = await getInventoryBalance(connection, v.productId);
    const averageCost = calculateWeightedAverageCost(currentStock, product.average_cost, v.quantity, v.unitCost);
    const totalCost = roundMoney(v.quantity * v.unitCost);
    const [result] = await connection.execute(
      `INSERT INTO inventory_movements (product_id, supplier_id, movement_type, movement_at, quantity,
        unit_of_measure, unit_cost, total_cost, storage_location, reference, notes, created_by)
       VALUES (?, ?, 'PURCHASE_IN', COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?, ?, ?, ?, ?, ?)`,
      [v.productId, v.supplierId ?? null, normalizeDateTime(v.movementAt), v.quantity,
       product.unit_of_measure, v.unitCost, totalCost, v.storageLocation ?? null,
       v.reference ?? null, v.notes ?? null, req.auth.userId]
    );
    await connection.execute("UPDATE inventory_products SET average_cost = ? WHERE id = ?", [averageCost, v.productId]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "inventory_movements", entityId: result.insertId, action: "PURCHASE_IN", newValues: { ...v, productId: v.productId, totalCost, averageCostAfter: averageCost }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Entrada de inventario registrada.", movementId: result.insertId, quantity: v.quantity, totalCost, averageCost, stockAfter: currentStock + v.quantity });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

async function issueInventoryToProject({ req, projectId, productId, quantity, movementAt, storageLocation, reference, notes, wellId, workOrderId, machineryId, responsibleEmployeeId, hourMeterReading, measurementMethod, applicationDepthM, applicationNotes, categoryCode, sourceModule, productType }) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const project = await ensureProject(connection, projectId, true);
    if (!project) { await connection.rollback(); return { status: 404, body: { ok: false, message: "Proyecto no encontrado." } }; }
    const [productRows] = await connection.execute("SELECT * FROM inventory_products WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE", [productId]);
    if (!productRows.length || productRows[0].product_type !== productType) { await connection.rollback(); return { status: 400, body: { ok: false, message: `Selecciona un producto activo de tipo ${productType}.` } }; }
    const product = productRows[0];
    if (productType === "FUEL" && !["L", "LT", "LITRO", "LITROS"].includes(String(product.unit_of_measure).trim().toUpperCase())) {
      await connection.rollback();
      return { status: 400, body: { ok: false, message: "El producto de combustible debe utilizar una unidad de medida en litros (L, LT o LITRO)." } };
    }
    if (wellId != null && !(await ensureWellInProject(connection, wellId, projectId, true))) { await connection.rollback(); return { status: 400, body: { ok: false, message: "El pozo no pertenece al proyecto." } }; }
    if (workOrderId != null && !(await ensureWorkOrder(connection, workOrderId, projectId, wellId, true))) { await connection.rollback(); return { status: 400, body: { ok: false, message: "La orden de trabajo no corresponde al proyecto/pozo." } }; }
    if (machineryId != null) {
      const [machineRows] = await connection.execute("SELECT id FROM machinery WHERE id = ? LIMIT 1", [machineryId]);
      if (!machineRows.length) { await connection.rollback(); return { status: 400, body: { ok: false, message: "Maquinaria no encontrada." } }; }
      if (!(await ensureActiveMachineryAssignment(connection, machineryId, projectId, workOrderId))) { await connection.rollback(); return { status: 409, body: { ok: false, message: "La maquinaria no tiene asignación vigente en el proyecto." } }; }
    }
    if (responsibleEmployeeId != null) {
      if (!(await ensureActiveEmployee(connection, responsibleEmployeeId))) { await connection.rollback(); return { status: 400, body: { ok: false, message: "Empleado responsable inexistente o inactivo." } }; }
      if (!(await ensureAssignedEmployee(connection, responsibleEmployeeId, projectId, movementAt ? movementAt.slice(0, 10) : todayMexico()))) { await connection.rollback(); return { status: 409, body: { ok: false, message: "El empleado responsable no tiene asignación vigente para esa fecha." } }; }
    }
    const stock = await getInventoryBalance(connection, productId);
    if (stock + 0.000001 < Number(quantity)) {
      await connection.rollback();
      return { status: 409, body: { ok: false, message: "Existencia insuficiente.", available: stock, requested: Number(quantity), unitOfMeasure: product.unit_of_measure } };
    }
    const unitCost = Number(product.average_cost);
    if (unitCost <= 0) { await connection.rollback(); return { status: 409, body: { ok: false, message: "El producto no tiene costo promedio. Registra primero una entrada de inventario con costo." } }; }
    const totalCost = calculateIssueCost(quantity, unitCost);
    const categoryId = await getCostCategory(connection, categoryCode);
    if (!categoryId) { await connection.rollback(); return { status: 500, body: { ok: false, message: `No existe la categoría de costo ${categoryCode}. Ejecuta los catálogos iniciales.` } }; }
    const movementDate = normalizeDateTime(movementAt);
    const [movementResult] = await connection.execute(
      `INSERT INTO inventory_movements (product_id, movement_type, movement_at, quantity,
        unit_of_measure, unit_cost, total_cost, storage_location, project_id, well_id,
        work_order_id, machinery_id, employee_id, reference, notes, created_by)
       VALUES (?, 'ISSUE_OUT', COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [productId, movementDate, quantity, product.unit_of_measure, unitCost, totalCost,
       storageLocation ?? null, projectId, wellId ?? null, workOrderId ?? null,
       machineryId ?? null, responsibleEmployeeId ?? null, reference ?? null, notes ?? null, req.auth.userId]
    );
    const movementId = movementResult.insertId;
    if (productType === "FUEL") {
      await connection.execute(
        `INSERT INTO fuel_issues (inventory_movement_id, machinery_id, liters, hour_meter_reading,
          measurement_method, responsible_employee_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [movementId, machineryId, quantity, hourMeterReading ?? null, measurementMethod, responsibleEmployeeId ?? null]
      );
    } else {
      await connection.execute(
        `INSERT INTO fluid_applications (inventory_movement_id, well_id, application_depth_m,
          application_notes, responsible_employee_id)
         VALUES (?, ?, ?, ?, ?)`,
        [movementId, wellId, applicationDepthM ?? null, applicationNotes ?? notes ?? null, responsibleEmployeeId ?? null]
      );
    }
    const costDate = (movementAt ? movementAt.slice(0, 10) : todayMexico());
    const description = productType === "FUEL" ? `Combustible: ${product.name}` : `Fluido de perforación: ${product.name}`;
    const [costResult] = await connection.execute(
      `INSERT INTO project_cost_entries (project_id, well_id, work_order_id, category_id,
        cost_date, description, quantity, unit, unit_cost, amount, currency,
        source_module, source_record_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MXN', ?, ?, ?)`,
      [projectId, wellId ?? null, workOrderId ?? null, categoryId, costDate, description,
       quantity, product.unit_of_measure, unitCost, totalCost, sourceModule, movementId, req.auth.userId]
    );
    await connection.execute("UPDATE inventory_movements SET cost_entry_id = ? WHERE id = ?", [costResult.insertId, movementId]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "inventory_movements", entityId: movementId, action: sourceModule, newValues: { projectId, wellId, workOrderId, productId, quantity, unitCost, totalCost, machineryId, responsibleEmployeeId }, ipAddress: req.ip });
    await connection.commit();
    return { status: 201, body: { ok: true, message: productType === "FUEL" ? "Carga de combustible registrada y costo imputado al proyecto." : "Aplicación de fluido registrada y costo imputado al proyecto.", movementId, costEntryId: costResult.insertId, quantity, unitOfMeasure: product.unit_of_measure, unitCost, totalCost, stockAfter: Number((stock - Number(quantity)).toFixed(3)) } };
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally { connection.release(); }
}

router.post("/projects/:projectId/fuel-issues", requirePermission("fuel.manage"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = fuelIssueSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de combustible inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  if (!v.machineryId) return res.status(400).json({ ok: false, message: "Debes indicar la maquinaria que recibe el combustible." });
  try {
    const result = await issueInventoryToProject({ req, projectId: projectId.data, productId: v.productId,
      quantity: v.liters, movementAt: v.movementAt, reference: v.reference, notes: v.notes,
      wellId: v.wellId ?? null, workOrderId: v.workOrderId ?? null, machineryId: v.machineryId,
      responsibleEmployeeId: v.responsibleEmployeeId ?? null, hourMeterReading: v.hourMeterReading ?? null,
      measurementMethod: v.measurementMethod, categoryCode: "FUEL", sourceModule: "FUEL_ISSUE", productType: "FUEL" });
    return res.status(result.status).json(result.body);
  } catch (error) { if (duplicate(error)) return res.status(409).json({ ok: false, message: "El movimiento de combustible ya fue registrado." }); return next(error); }
});

router.post("/projects/:projectId/fluid-applications", requirePermission("fluids.manage"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = fluidApplicationSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de aplicación de fluido inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  if (!v.wellId) return res.status(400).json({ ok: false, message: "Debes indicar el pozo al que se aplica el fluido." });
  try {
    const result = await issueInventoryToProject({ req, projectId: projectId.data, productId: v.productId,
      quantity: v.quantity, movementAt: v.movementAt, storageLocation: v.storageLocation,
      reference: v.reference, notes: v.applicationNotes, wellId: v.wellId,
      workOrderId: v.workOrderId ?? null, responsibleEmployeeId: v.responsibleEmployeeId ?? null,
      applicationDepthM: v.applicationDepthM ?? null, applicationNotes: v.applicationNotes ?? null,
      categoryCode: "DRILLING_FLUIDS", sourceModule: "FLUID_APPLICATION", productType: "DRILLING_FLUID" });
    return res.status(result.status).json(result.body);
  } catch (error) { if (duplicate(error)) return res.status(409).json({ ok: false, message: "La aplicación de fluido ya fue registrada." }); return next(error); }
});

router.get("/projects/:projectId/inventory-consumptions", requirePermission("inventory.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT im.id AS movementId, im.movement_at AS movementAt,
              im.movement_type AS movementType, ip.sku, ip.name AS productName,
              ip.product_type AS productType, im.quantity, im.unit_of_measure AS unitOfMeasure,
              im.unit_cost AS unitCost, im.total_cost AS totalCost,
              m.name AS machineryName, w.well_code AS wellCode, e.full_name AS responsibleName,
              im.reference, im.notes
       FROM inventory_movements im INNER JOIN inventory_products ip ON ip.id = im.product_id
       LEFT JOIN machinery m ON m.id = im.machinery_id
       LEFT JOIN wells w ON w.id = im.well_id
       LEFT JOIN employees e ON e.id = im.employee_id
       WHERE im.project_id = ? AND im.movement_type = 'ISSUE_OUT'
         AND ip.product_type IN ('FUEL','DRILLING_FLUID')
       ORDER BY im.movement_at DESC, im.id DESC`, [projectId.data]
    );
    return res.json({ ok: true, consumptions: rows });
  } catch (error) { return next(error); }
});

// -----------------------------------------------------------------------------
// Asistencia operativa: captura incidencia/horario, sin liquidar nómina todavía.
// La fórmula salarial se validará con SOIL-MEX antes de generar descuentos.
// -----------------------------------------------------------------------------
router.post("/projects/:projectId/attendance", requirePermission("attendance.manage"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = attendanceSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de asistencia inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const v = parsed.data;
  try {
    if (!(await ensureProject(pool, projectId.data))) return res.status(404).json({ ok: false, message: "Proyecto no encontrado." });
    if (!(await ensureActiveEmployee(pool, v.employeeId))) return res.status(404).json({ ok: false, message: "Empleado inexistente o inactivo." });
    if (!(await ensureAssignedEmployee(pool, v.employeeId, projectId.data, v.attendanceDate))) return res.status(409).json({ ok: false, message: "El empleado no tiene una asignación vigente a ese proyecto en la fecha indicada." });
    if (v.workOrderId != null && !(await ensureWorkOrder(pool, v.workOrderId, projectId.data))) return res.status(400).json({ ok: false, message: "La orden de trabajo no pertenece al proyecto." });
    if (v.actualStart && v.actualEnd) {
      const computed = calculateEffectiveHours(v.actualStart, v.actualEnd, 0);
      if (v.workedHours > computed + 0.01) return res.status(400).json({ ok: false, message: "Las horas trabajadas superan el horario real registrado." });
    }
    const [result] = await pool.execute(
      `INSERT INTO attendance (employee_id, project_id, work_order_id, attendance_date, shift_code,
        status, scheduled_start, scheduled_end, actual_start, actual_end, worked_hours, notes, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [v.employeeId, projectId.data, v.workOrderId ?? null, v.attendanceDate, v.shiftCode, v.status,
       normalizeTime(v.scheduledStart), normalizeTime(v.scheduledEnd), normalizeTime(v.actualStart), normalizeTime(v.actualEnd),
       v.workedHours, v.notes ?? null, req.auth.userId]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "attendance", entityId: result.insertId, action: "CREATE", newValues: { ...v, projectId: projectId.data }, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Asistencia registrada.", attendanceId: result.insertId });
  } catch (error) {
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "Ya existe un registro de asistencia para ese empleado, fecha y turno." });
    return next(error);
  }
});

router.get("/projects/:projectId/attendance", requirePermission("attendance.manage"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  const from = req.query.from ? dateSchema.safeParse(req.query.from) : null;
  const to = req.query.to ? dateSchema.safeParse(req.query.to) : null;
  if ((from && !from.success) || (to && !to.success)) return res.status(400).json({ ok: false, message: "Utiliza fechas YYYY-MM-DD en from/to." });
  try {
    const [rows] = await pool.execute(
      `SELECT a.id, a.employee_id AS employeeId, e.full_name AS employeeName,
              e.job_title AS jobTitle, a.project_id AS projectId, a.work_order_id AS workOrderId,
              a.attendance_date AS attendanceDate, a.shift_code AS shiftCode,
              a.status, a.scheduled_start AS scheduledStart, a.scheduled_end AS scheduledEnd,
              a.actual_start AS actualStart, a.actual_end AS actualEnd,
              a.worked_hours AS workedHours, a.notes
       FROM attendance a INNER JOIN employees e ON e.id = a.employee_id
       WHERE a.project_id = ? AND (? IS NULL OR a.attendance_date >= ?)
         AND (? IS NULL OR a.attendance_date <= ?)
       ORDER BY a.attendance_date DESC, e.full_name`,
      [projectId.data, from?.data ?? null, from?.data ?? null, to?.data ?? null, to?.data ?? null]
    );
    return res.json({ ok: true, attendance: rows });
  } catch (error) { return next(error); }
});

router.get("/projects/:projectId/summary", requirePermission("costs.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [logRows] = await pool.execute(
      `SELECT COUNT(*) AS drillingDays, COALESCE(SUM(meters_drilled), 0) AS metersDrilled,
              COALESCE(SUM(effective_hours), 0) AS effectiveHours,
              COALESCE(SUM(downtime_hours), 0) AS downtimeHours
       FROM drilling_logs dl INNER JOIN work_orders wo ON wo.id = dl.work_order_id
       WHERE wo.project_id = ?`, [projectId.data]
    );
    const [fuelRows] = await pool.execute(
      `SELECT COALESCE(SUM(fi.liters), 0) AS fuelLiters,
              COALESCE(SUM(im.total_cost), 0) AS fuelCost
       FROM fuel_issues fi INNER JOIN inventory_movements im ON im.id = fi.inventory_movement_id
       WHERE im.project_id = ?`, [projectId.data]
    );
    const [fluidRows] = await pool.execute(
      `SELECT COALESCE(SUM(im.quantity), 0) AS fluidQuantity,
              COALESCE(SUM(im.total_cost), 0) AS fluidCost
       FROM fluid_applications fa INNER JOIN inventory_movements im ON im.id = fa.inventory_movement_id
       WHERE im.project_id = ?`, [projectId.data]
    );
    const [costRows] = await pool.execute(
      `SELECT COALESCE(SUM(pce.amount), 0) AS recognizedCosts
       FROM project_cost_entries pce WHERE pce.project_id = ? AND pce.status = 'RECOGNIZED'`, [projectId.data]
    );
    const meters = Number(logRows[0].metersDrilled);
    const recognizedCosts = Number(costRows[0].recognizedCosts);
    return res.json({ ok: true, projectId: projectId.data, summary: {
      drillingDays: Number(logRows[0].drillingDays), metersDrilled: meters,
      effectiveHours: Number(logRows[0].effectiveHours), downtimeHours: Number(logRows[0].downtimeHours),
      fuelLiters: Number(fuelRows[0].fuelLiters), fuelCost: Number(fuelRows[0].fuelCost),
      fluidQuantity: Number(fluidRows[0].fluidQuantity), fluidCost: Number(fluidRows[0].fluidCost),
      recognizedCosts, recognizedCostPerMeter: meters > 0 ? Number((recognizedCosts / meters).toFixed(2)) : null
    } });
  } catch (error) { return next(error); }
});


router.get(
  "/projects/:projectId/productivity",
  requirePermission("operations.read"),
  async (req, res, next) => {
    const projectId = idSchema.safeParse(req.params.projectId);

    if (!projectId.success) {
      return res.status(400).json({
        ok: false,
        message: "Identificador de proyecto inválido."
      });
    }

    try {
      // 1. Verificar que el proyecto exista
      const [projectRows] = await pool.execute(
        `SELECT id, project_code AS projectCode, name, status
         FROM projects
         WHERE id = ?
         LIMIT 1`,
        [projectId.data]
      );

      if (!projectRows.length) {
        return res.status(404).json({
          ok: false,
          message: "Proyecto no encontrado."
        });
      }

      // 2. Indicadores generales de perforación
      const [totalsRows] = await pool.execute(
        `SELECT
           COUNT(*) AS drillingLogsCount,
           COUNT(DISTINCT log_date) AS drillingDays,
           COALESCE(SUM(meters_drilled), 0) AS metersDrilled,
           COALESCE(SUM(effective_hours), 0) AS effectiveHours,
           COALESCE(SUM(downtime_hours), 0) AS downtimeHours
         FROM drilling_logs dl
         INNER JOIN work_orders wo ON wo.id = dl.work_order_id
         WHERE wo.project_id = ?`,
        [projectId.data]
      );

      // 3. Productividad por jornada
      const [dailyRows] = await pool.execute(
        `SELECT
           DATE_FORMAT(dl.log_date, '%Y-%m-%d') AS logDate,
           COUNT(*) AS drillingLogsCount,
           SUM(dl.meters_drilled) AS metersDrilled,
           SUM(COALESCE(dl.effective_hours, 0)) AS effectiveHours,
           SUM(COALESCE(dl.downtime_hours, 0)) AS downtimeHours
         FROM drilling_logs dl
         INNER JOIN work_orders wo ON wo.id = dl.work_order_id
         WHERE wo.project_id = ?
         GROUP BY dl.log_date
         ORDER BY dl.log_date`,
        [projectId.data]
      );

      // 4. Productividad por pozo
      const [wellRows] = await pool.execute(
        `SELECT
           w.id AS wellId,
           w.well_code AS wellCode,
           w.name AS wellName,
           COUNT(dl.id) AS drillingLogsCount,
           COALESCE(SUM(dl.meters_drilled), 0) AS metersDrilled,
           COALESCE(SUM(dl.effective_hours), 0) AS effectiveHours,
           COALESCE(SUM(dl.downtime_hours), 0) AS downtimeHours
         FROM drilling_logs dl
         INNER JOIN work_orders wo ON wo.id = dl.work_order_id
         INNER JOIN wells w ON w.id = dl.well_id
         WHERE wo.project_id = ?
         GROUP BY w.id, w.well_code, w.name
         ORDER BY metersDrilled DESC`,
        [projectId.data]
      );

      // 5. Rendimiento por maquinaria
      const [machineryRows] = await pool.execute(
        `SELECT
           m.id AS machineryId,
           m.asset_code AS assetCode,
           m.name AS machineryName,
           COUNT(dl.id) AS drillingLogsCount,
           COALESCE(SUM(dl.meters_drilled), 0) AS metersDrilled,
           COALESCE(SUM(dl.effective_hours), 0) AS effectiveHours,
           COALESCE(SUM(dl.downtime_hours), 0) AS downtimeHours
         FROM drilling_logs dl
         INNER JOIN work_orders wo ON wo.id = dl.work_order_id
         INNER JOIN machinery m ON m.id = dl.machinery_id
         WHERE wo.project_id = ?
         GROUP BY m.id, m.asset_code, m.name
         ORDER BY metersDrilled DESC`,
        [projectId.data]
      );

      // 6. Consumo de combustible por maquinaria
      const [fuelRows] = await pool.execute(
        `SELECT
           im.machinery_id AS machineryId,
           m.asset_code AS assetCode,
           m.name AS machineryName,
           COALESCE(SUM(im.quantity), 0) AS litersConsumed,
           COALESCE(SUM(im.total_cost), 0) AS fuelCost
         FROM inventory_movements im
         INNER JOIN inventory_products ip ON ip.id = im.product_id
         LEFT JOIN machinery m ON m.id = im.machinery_id
         WHERE im.project_id = ?
           AND im.movement_type = 'ISSUE_OUT'
           AND ip.product_type = 'FUEL'
         GROUP BY im.machinery_id, m.asset_code, m.name
         ORDER BY litersConsumed DESC`,
        [projectId.data]
      );

      // 7. Costos operativos reconocidos
      const [costRows] = await pool.execute(
        `SELECT
           cc.code AS categoryCode,
           cc.name AS categoryName,
           COALESCE(SUM(pce.amount), 0) AS amount
         FROM project_cost_entries pce
         INNER JOIN cost_categories cc ON cc.id = pce.category_id
         WHERE pce.project_id = ?
           AND pce.status = 'RECOGNIZED'
         GROUP BY cc.id, cc.code, cc.name
         ORDER BY amount DESC`,
        [projectId.data]
      );

      // 8. Incidentes registrados
      const [incidentRows] = await pool.execute(
        `SELECT
           COUNT(di.id) AS incidentCount,
           COALESCE(
             SUM(
               CASE
                 WHEN di.started_at IS NOT NULL
                  AND di.ended_at IS NOT NULL
                 THEN TIMESTAMPDIFF(
                   SECOND, di.started_at, di.ended_at
                 ) / 3600
                 ELSE 0
               END
             ), 0
           ) AS incidentDurationHours
         FROM drilling_logs dl
         INNER JOIN work_orders wo ON wo.id = dl.work_order_id
         LEFT JOIN drilling_incidents di
           ON di.drilling_log_id = dl.id
         WHERE wo.project_id = ?`,
        [projectId.data]
      );

      // 9. Formatear indicadores numéricos
      const number = (value) => Number(value ?? 0);

      const round = (value) =>
        Math.round((value + Number.EPSILON) * 100) / 100;

      const productivity = (meters, hours) =>
        hours > 0 ? round(meters / hours) : null;

      const dailyDowntimeHours = dailyRows.reduce(
  (sum, row) => sum + number(row.downtimeHours),
  0
);

      const meters = number(totalsRows[0].metersDrilled);
      const hours = number(totalsRows[0].effectiveHours);
      const days = number(totalsRows[0].drillingDays);

      const fuelLiters = fuelRows.reduce(
        (sum, row) => sum + number(row.litersConsumed), 0
      );

      const fuelCost = fuelRows.reduce(
        (sum, row) => sum + number(row.fuelCost), 0
      );

      const recognizedCosts = costRows.reduce(
        (sum, row) => sum + number(row.amount), 0
      );

      // 10. Respuesta del reporte
      return res.json({
        ok: true,
        project: projectRows[0],

        summary: {
          drillingLogsCount: number(totalsRows[0].drillingLogsCount),
          drillingDays: days,

          metersDrilled: round(meters),
          effectiveHours: round(hours),
          downtimeHours: round(dailyDowntimeHours),

          metersPerEffectiveHour: productivity(meters, hours),

          averageMetersPerDay:
            days > 0 ? round(meters / days) : null,

          fuelLitersConsumed: round(fuelLiters),
          fuelCost: round(fuelCost),

          fuelLitersPerMeter:
            meters > 0 ? round(fuelLiters / meters) : null,

          recognizedCosts: round(recognizedCosts),

          costPerDrilledMeter:
            meters > 0 ? round(recognizedCosts / meters) : null,

          incidentCount: number(incidentRows[0].incidentCount),

          incidentDurationHours:
            round(number(incidentRows[0].incidentDurationHours))
        },

        byDay: dailyRows.map((row) => ({
          logDate: row.logDate,
          drillingLogsCount: number(row.drillingLogsCount),
          metersDrilled: round(number(row.metersDrilled)),
          effectiveHours: round(number(row.effectiveHours)),
          downtimeHours: round(number(row.downtimeHours)),
          metersPerEffectiveHour: productivity(
            number(row.metersDrilled),
            number(row.effectiveHours)
          )
        })),

        byWell: wellRows.map((row) => ({
          wellId: row.wellId,
          wellCode: row.wellCode,
          wellName: row.wellName,
          drillingLogsCount: number(row.drillingLogsCount),
          metersDrilled: round(number(row.metersDrilled)),
          effectiveHours: round(number(row.effectiveHours)),
          downtimeHours: round(number(row.downtimeHours)),
          metersPerEffectiveHour: productivity(
            number(row.metersDrilled),
            number(row.effectiveHours)
          )
        })),

        byMachinery: machineryRows.map((row) => ({
          machineryId: row.machineryId,
          assetCode: row.assetCode,
          machineryName: row.machineryName,
          drillingLogsCount: number(row.drillingLogsCount),
          metersDrilled: round(number(row.metersDrilled)),
          effectiveHours: round(number(row.effectiveHours)),
          downtimeHours: round(number(row.downtimeHours)),
          metersPerEffectiveHour: productivity(
            number(row.metersDrilled),
            number(row.effectiveHours)
          )
        })),

        fuelByMachinery: fuelRows.map((row) => ({
          machineryId: row.machineryId,
          assetCode: row.assetCode,
          machineryName: row.machineryName,
          litersConsumed: round(number(row.litersConsumed)),
          fuelCost: round(number(row.fuelCost))
        })),

        costsByCategory: costRows.map((row) => ({
          categoryCode: row.categoryCode,
          categoryName: row.categoryName,
          amount: round(number(row.amount))
        })),

        metricNotes: [
          "Productivity is calculated using meters drilled divided by effective hours.",
          "Downtime hours come from the drilling logs.",
          "Incident duration is reported separately and is not added to downtime hours to avoid double counting.",
          "Recognized costs include all recognized project cost categories, not only fuel.",
          "Fuel consumption is calculated from inventory ISSUE_OUT movements."
        ]
      });

    } catch (error) {
      return next(error);
    }
  }
);


export default router;
