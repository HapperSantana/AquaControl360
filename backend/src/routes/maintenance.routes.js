import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const optionalId = z.coerce.number().int().positive().safe().nullable().optional();
const positive = (max = 999999999) => z.coerce.number().finite().positive().max(max);
const maintenanceTypes = ["WELL_CLEANING", "PUMP_CLEANING", "PANEL_CLEANING", "INSPECTION", "OTHER"];
const statusTransitions = Object.freeze({
  PLANNED: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: []
});

const createOrderSchema = z.object({
  projectId: optionalId,
  wellId: idSchema,
  pumpInstallationId: optionalId,
  solarSystemId: optionalId,
  maintenanceType: z.enum(maintenanceTypes),
  requestedAt: dateSchema.nullable().optional(),
  recommendedDueDate: dateSchema.nullable().optional(),
  scheduledAt: dateTimeSchema.nullable().optional(),
  notes: optionalText(12000)
}).strict().superRefine((value, ctx) => {
  if (value.pumpInstallationId && value.solarSystemId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["solarSystemId"], message: "Selecciona bomba o sistema solar, no ambos en una misma orden." });
  }
  if (value.maintenanceType === "PUMP_CLEANING" && !value.pumpInstallationId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["pumpInstallationId"], message: "La limpieza de bomba requiere identificar la instalación." });
  }
  if (value.maintenanceType === "PANEL_CLEANING" && !value.solarSystemId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["solarSystemId"], message: "La limpieza de paneles requiere identificar el sistema solar." });
  }
});
const statusSchema = z.object({ status: z.enum(["PLANNED", "SCHEDULED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]) }).strict();
const taskSchema = z.object({
  taskName: z.string().trim().min(2).max(180),
  description: optionalText(12000),
  performedByEmployeeId: optionalId
}).strict();
const taskUpdateSchema = z.object({
  taskName: z.string().trim().min(2).max(180).optional(),
  description: optionalText(12000),
  result: optionalText(12000),
  performedByEmployeeId: optionalId,
  completedAt: dateTimeSchema.nullable().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo.");
const costItemSchema = z.object({
  description: z.string().trim().min(3).max(255),
  quantity: positive(999999999).default(1),
  unit: z.string().trim().min(1).max(30).default("SERVICIO"),
  unitCost: z.coerce.number().finite().min(0).max(999999999.9999),
  costDate: dateSchema,
  categoryCode: z.string().trim().min(2).max(40).default("MAINTENANCE"),
  notes: optionalText(4000)
}).strict();

function normalizeDateTime(value) {
  if (!value) return null;
  const normalized = value.replace("T", " ");
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized;
}
function roundMoney(value) { return Number(Number(value).toFixed(2)); }

async function getOrder(executor, orderId, lock = false) {
  const [rows] = await executor.execute(
    `SELECT mo.*, p.project_code AS projectCode, w.well_code AS wellCode,
            w.name AS wellName
     FROM maintenance_orders mo
     INNER JOIN wells w ON w.id = mo.well_id
     LEFT JOIN projects p ON p.id = mo.project_id
     WHERE mo.id = ? LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [orderId]
  );
  return rows[0] || null;
}

router.get("/orders", requirePermission("maintenance.read"), async (req, res, next) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : null;
  const type = req.query.type ? String(req.query.type).toUpperCase() : null;
  const wellId = req.query.wellId ? idSchema.safeParse(req.query.wellId) : null;
  if (status && !["PLANNED", "SCHEDULED", "IN_PROGRESS", "COMPLETED", "CANCELLED"].includes(status)) return res.status(400).json({ ok: false, message: "Estado de mantenimiento inválido." });
  if (type && !maintenanceTypes.includes(type)) return res.status(400).json({ ok: false, message: "Tipo de mantenimiento inválido." });
  if (wellId && !wellId.success) return res.status(400).json({ ok: false, message: "wellId inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT mo.id, mo.project_id AS projectId, mo.well_id AS wellId,
              mo.pump_installation_id AS pumpInstallationId, mo.solar_system_id AS solarSystemId,
              mo.maintenance_type AS maintenanceType, mo.requested_at AS requestedAt,
              mo.recommended_due_date AS recommendedDueDate, mo.scheduled_at AS scheduledAt,
              mo.completed_at AS completedAt, mo.status, mo.notes,
              w.well_code AS wellCode, w.name AS wellName, p.project_code AS projectCode
       FROM maintenance_orders mo
       INNER JOIN wells w ON w.id = mo.well_id
       LEFT JOIN projects p ON p.id = mo.project_id
       WHERE (? IS NULL OR mo.status = ?) AND (? IS NULL OR mo.maintenance_type = ?)
         AND (? IS NULL OR mo.well_id = ?)
       ORDER BY COALESCE(mo.scheduled_at, TIMESTAMP(mo.recommended_due_date)), mo.id DESC`,
      [status, status, type, type, wellId?.data ?? null, wellId?.data ?? null]
    );
    return res.json({ ok: true, maintenanceOrders: rows });
  } catch (error) { return next(error); }
});

router.post("/orders", requirePermission("maintenance.manage"), async (req, res, next) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de mantenimiento inválidos.", errors: parsed.error.flatten() });
  const value = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [wellRows] = await connection.execute("SELECT id, project_id FROM wells WHERE id = ? LIMIT 1 FOR UPDATE", [value.wellId]);
    if (!wellRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Pozo no encontrado." }); }
    const actualProjectId = value.projectId ?? null;
    if (actualProjectId !== null && Number(wellRows[0].project_id) !== Number(actualProjectId)) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "El pozo no pertenece al proyecto indicado." });
    }
    if (value.pumpInstallationId) {
      const [pumpRows] = await connection.execute("SELECT id FROM pump_installations WHERE id = ? AND well_id = ? AND status = 'ACTIVE' LIMIT 1", [value.pumpInstallationId, value.wellId]);
      if (!pumpRows.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "La bomba no está activa o no pertenece al pozo." }); }
    }
    if (value.solarSystemId) {
      const [solarRows] = await connection.execute("SELECT id FROM solar_systems WHERE id = ? AND well_id = ? AND status IN ('INSTALLED','ACTIVE','MAINTENANCE') LIMIT 1", [value.solarSystemId, value.wellId]);
      if (!solarRows.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El sistema solar no está instalado o no pertenece al pozo." }); }
    }
    const [result] = await connection.execute(
      `INSERT INTO maintenance_orders (project_id, well_id, pump_installation_id, solar_system_id,
       maintenance_type, requested_at, recommended_due_date, scheduled_at, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actualProjectId, value.wellId, value.pumpInstallationId ?? null, value.solarSystemId ?? null,
       value.maintenanceType, value.requestedAt ?? null, value.recommendedDueDate ?? null,
       normalizeDateTime(value.scheduledAt), value.notes ?? null]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "maintenance_orders", entityId: result.insertId, action: "CREATE", newValues: value, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Orden de mantenimiento creada.", maintenanceOrderId: result.insertId });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.get("/orders/:id", requirePermission("maintenance.read"), async (req, res, next) => {
  const orderId = idSchema.safeParse(req.params.id);
  if (!orderId.success) return res.status(400).json({ ok: false, message: "Orden inválida." });
  try {
    const order = await getOrder(pool, orderId.data);
    if (!order) return res.status(404).json({ ok: false, message: "Orden de mantenimiento no encontrada." });
    const [tasks] = await pool.execute(
      `SELECT mt.id, mt.task_name AS taskName, mt.description, mt.result,
              mt.performed_by_employee_id AS performedByEmployeeId,
              e.full_name AS performedByName, mt.completed_at AS completedAt
       FROM maintenance_tasks mt LEFT JOIN employees e ON e.id = mt.performed_by_employee_id
       WHERE mt.maintenance_order_id = ? ORDER BY mt.id`, [orderId.data]
    );
    const [costItems] = await pool.execute(
      `SELECT id, description, quantity, unit, unit_cost AS unitCost, amount,
              cost_date AS costDate, cost_entry_id AS costEntryId
       FROM maintenance_cost_items WHERE maintenance_order_id = ? ORDER BY id`, [orderId.data]
    );
    return res.json({ ok: true, maintenanceOrder: order, tasks, costItems });
  } catch (error) { return next(error); }
});

router.patch("/orders/:id/status", requirePermission("maintenance.manage"), async (req, res, next) => {
  const orderId = idSchema.safeParse(req.params.id);
  const parsed = statusSchema.safeParse(req.body);
  if (!orderId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Estado de mantenimiento inválido.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const order = await getOrder(connection, orderId.data, true);
    if (!order) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Orden de mantenimiento no encontrada." }); }
    const nextStatus = parsed.data.status;
    if (!(statusTransitions[order.status] || []).includes(nextStatus)) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: `Transición no permitida: ${order.status} -> ${nextStatus}.` });
    }
    if (nextStatus === "COMPLETED") {
      const [incomplete] = await connection.execute("SELECT COUNT(*) AS pending FROM maintenance_tasks WHERE maintenance_order_id = ? AND completed_at IS NULL", [orderId.data]);
      if (Number(incomplete[0].pending) > 0) {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "Completa o elimina las tareas pendientes antes de cerrar la orden.", pendingTasks: Number(incomplete[0].pending) });
      }
    }
    await connection.execute(
      `UPDATE maintenance_orders SET status = ?,
       scheduled_at = CASE WHEN ? = 'SCHEDULED' AND scheduled_at IS NULL THEN CURRENT_TIMESTAMP ELSE scheduled_at END,
       completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE completed_at END
       WHERE id = ?`, [nextStatus, nextStatus, nextStatus, orderId.data]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "maintenance_orders", entityId: orderId.data, action: "STATUS_CHANGE", oldValues: { status: order.status }, newValues: { status: nextStatus }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Estado de mantenimiento actualizado.", previousStatus: order.status, status: nextStatus });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.post("/orders/:id/tasks", requirePermission("maintenance.manage"), async (req, res, next) => {
  const orderId = idSchema.safeParse(req.params.id);
  const parsed = taskSchema.safeParse(req.body);
  if (!orderId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de tarea inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const value = parsed.data;
  try {
    const order = await getOrder(pool, orderId.data);
    if (!order) return res.status(404).json({ ok: false, message: "Orden de mantenimiento no encontrada." });
    if (["COMPLETED", "CANCELLED"].includes(order.status)) return res.status(409).json({ ok: false, message: "No se pueden agregar tareas a una orden cerrada." });
    if (value.performedByEmployeeId) {
      const [employees] = await pool.execute("SELECT id FROM employees WHERE id = ? AND is_active = TRUE LIMIT 1", [value.performedByEmployeeId]);
      if (!employees.length) return res.status(400).json({ ok: false, message: "Empleado inexistente o inactivo." });
    }
    const [result] = await pool.execute(
      `INSERT INTO maintenance_tasks (maintenance_order_id, task_name, description, performed_by_employee_id)
       VALUES (?, ?, ?, ?)`,
      [orderId.data, value.taskName, value.description ?? null, value.performedByEmployeeId ?? null]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "maintenance_tasks", entityId: result.insertId, action: "CREATE", newValues: value, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Tarea de mantenimiento registrada.", taskId: result.insertId });
  } catch (error) { return next(error); }
});

router.patch("/tasks/:id", requirePermission("maintenance.manage"), async (req, res, next) => {
  const taskId = idSchema.safeParse(req.params.id);
  const parsed = taskUpdateSchema.safeParse(req.body);
  if (!taskId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de tarea inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const value = parsed.data;
  const map = { taskName: "task_name", description: "description", result: "result", performedByEmployeeId: "performed_by_employee_id", completedAt: "completed_at" };
  try {
    const [existing] = await pool.execute(
      `SELECT mt.id, mt.maintenance_order_id AS maintenanceOrderId, mo.status AS orderStatus
       FROM maintenance_tasks mt INNER JOIN maintenance_orders mo ON mo.id = mt.maintenance_order_id
       WHERE mt.id = ? LIMIT 1`, [taskId.data]
    );
    if (!existing.length) return res.status(404).json({ ok: false, message: "Tarea no encontrada." });
    if (["COMPLETED", "CANCELLED"].includes(existing[0].orderStatus)) return res.status(409).json({ ok: false, message: "La orden está cerrada y no admite cambios." });
    if (value.performedByEmployeeId) {
      const [employees] = await pool.execute("SELECT id FROM employees WHERE id = ? AND is_active = TRUE LIMIT 1", [value.performedByEmployeeId]);
      if (!employees.length) return res.status(400).json({ ok: false, message: "Empleado inexistente o inactivo." });
    }
    const entries = Object.entries(value);
    const assignments = entries.map(([key]) => `\`${map[key]}\` = ?`).join(", ");
    await pool.execute(`UPDATE maintenance_tasks SET ${assignments} WHERE id = ?`, [...entries.map(([key, val]) => key === "completedAt" ? normalizeDateTime(val) : val), taskId.data]);
    await writeAudit(pool, { userId: req.auth.userId, entityName: "maintenance_tasks", entityId: taskId.data, action: "UPDATE", newValues: value, ipAddress: req.ip });
    return res.json({ ok: true, message: "Tarea de mantenimiento actualizada." });
  } catch (error) { return next(error); }
});

router.post("/orders/:id/cost-items", requirePermission("maintenance.costs.manage"), async (req, res, next) => {
  const orderId = idSchema.safeParse(req.params.id);
  const parsed = costItemSchema.safeParse(req.body);
  if (!orderId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de costo de mantenimiento inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const value = parsed.data;
  const amount = roundMoney(value.quantity * value.unitCost);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const order = await getOrder(connection, orderId.data, true);
    if (!order) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Orden de mantenimiento no encontrada." }); }
    const [categories] = await connection.execute("SELECT id FROM cost_categories WHERE code = ? AND is_active = TRUE LIMIT 1", [value.categoryCode]);
    if (!categories.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: `No existe la categoría de costo ${value.categoryCode}.` }); }
    const [itemResult] = await connection.execute(
      `INSERT INTO maintenance_cost_items (maintenance_order_id, category_id, description, quantity,
       unit, unit_cost, amount, cost_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orderId.data, categories[0].id, value.description, value.quantity, value.unit, value.unitCost, amount, value.costDate, value.notes ?? null, req.auth.userId]
    );
    let costEntryId = null;
    if (order.project_id !== null) {
      const [costResult] = await connection.execute(
        `INSERT INTO project_cost_entries (project_id, well_id, category_id, cost_date,
         description, quantity, unit, unit_cost, amount, currency, source_module,
         source_record_id, line_number, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MXN', 'MAINTENANCE_COST', ?, 1, 'RECOGNIZED', ?)`,
        [order.project_id, order.well_id, categories[0].id, value.costDate, value.description,
         value.quantity, value.unit, value.unitCost, amount, itemResult.insertId, req.auth.userId]
      );
      costEntryId = costResult.insertId;
      await connection.execute("UPDATE maintenance_cost_items SET cost_entry_id = ? WHERE id = ?", [costEntryId, itemResult.insertId]);
    }
    await writeAudit(connection, { userId: req.auth.userId, entityName: "maintenance_cost_items", entityId: itemResult.insertId, action: "CREATE", newValues: { ...value, amount, costEntryId, orderId: orderId.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: order.project_id === null ? "Costo registrado en el expediente de mantenimiento." : "Costo registrado y reconocido en el proyecto.", costItemId: itemResult.insertId, costEntryId, amount, currency: "MXN" });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

export default router;
