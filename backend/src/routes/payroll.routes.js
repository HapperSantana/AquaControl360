import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { calculateWeeklyPayroll, isSevenCalendarDayPeriod, roundMoney } from "../utils/payroll-calculations.js";

const router = Router();
router.use(authenticate);
const idSchema = z.coerce.number().int().positive().safe();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const positive = (max = 999999999) => z.coerce.number().finite().positive().max(max);
const nonNegative = (max = 999999999) => z.coerce.number().finite().min(0).max(max);
const optionalText = (max) => z.string().trim().max(max).nullable().optional();

const createPeriodSchema = z.object({
  periodStart: dateSchema,
  periodEnd: dateSchema,
  workingDaysPerWeek: z.coerce.number().int().min(1).max(7).default(6),
  absenceDeductionEnabled: z.boolean().default(true),
  notes: optionalText(12000)
}).strict().superRefine((value, ctx) => {
  if (!isSevenCalendarDayPeriod(value.periodStart, value.periodEnd)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["periodEnd"], message: "El periodo debe abarcar exactamente siete días naturales (inicio y fin inclusivos)." });
  }
});
const calculateSchema = z.object({
  otherAdjustments: z.record(z.string(), z.number().finite()).optional().default({})
}).strict();
const statusSchema = z.object({ status: z.enum(["REVIEW", "DRAFT", "APPROVED", "CLOSED"]) }).strict();
const paymentSchema = z.object({
  paymentReference: z.string().trim().min(2).max(120),
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/).optional()
}).strict();
const allocationSchema = z.object({
  projectId: idSchema,
  workOrderId: idSchema.nullable().optional(),
  allocationDate: dateSchema,
  hoursAllocated: nonNegative(24).nullable().optional(),
  amount: positive(999999999.99),
  notes: optionalText(255)
}).strict();

function normalizeDateTime(value) {
  if (!value) return null;
  const normalized = value.replace("T", " ");
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized;
}
function duplicate(error) { return error?.code === "ER_DUP_ENTRY"; }

async function loadPeriod(executor, periodId, lock = false) {
  const [rows] = await executor.execute(
    `SELECT id, period_start AS periodStart, period_end AS periodEnd, status,
            working_days_per_week AS workingDaysPerWeek,
            absence_deduction_enabled AS absenceDeductionEnabled,
            approved_by AS approvedBy, approved_at AS approvedAt, notes
     FROM payroll_periods WHERE id = ? LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [periodId]
  );
  return rows[0] || null;
}

async function loadDetails(executor, periodId) {
  const [rows] = await executor.execute(
    `SELECT pd.id, pd.payroll_period_id AS payrollPeriodId, pd.employee_id AS employeeId,
            e.employee_number AS employeeNumber, e.full_name AS employeeName, e.job_title AS jobTitle,
            pd.weekly_salary AS weeklySalary, pd.payable_days AS payableDays,
            pd.absence_count AS absenceCount, pd.absence_deduction AS absenceDeduction,
            pd.other_adjustments AS otherAdjustments, pd.gross_amount AS grossAmount,
            pd.net_amount AS netAmount, pd.paid_at AS paidAt, pd.payment_reference AS paymentReference,
            pd.status
     FROM payroll_details pd INNER JOIN employees e ON e.id = pd.employee_id
     WHERE pd.payroll_period_id = ? ORDER BY e.full_name`, [periodId]
  );
  return rows;
}

router.get("/periods", requirePermission("payroll.read"), async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT pp.id, pp.period_start AS periodStart, pp.period_end AS periodEnd,
              pp.status, pp.working_days_per_week AS workingDaysPerWeek,
              pp.absence_deduction_enabled AS absenceDeductionEnabled,
              COUNT(pd.id) AS employeeCount, COALESCE(SUM(pd.net_amount),0) AS netTotal
       FROM payroll_periods pp LEFT JOIN payroll_details pd ON pd.payroll_period_id = pp.id
       GROUP BY pp.id ORDER BY pp.period_start DESC, pp.id DESC LIMIT 100`
    );
    return res.json({ ok: true, payrollPeriods: rows });
  } catch (error) { return next(error); }
});

router.post("/periods", requirePermission("payroll.manage"), async (req, res, next) => {
  const parsed = createPeriodSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos del periodo de nómina inválidos.", errors: parsed.error.flatten() });
  const value = parsed.data;
  try {
    const [result] = await pool.execute(
      `INSERT INTO payroll_periods (period_start, period_end, working_days_per_week, absence_deduction_enabled, notes)
       VALUES (?, ?, ?, ?, ?)`,
      [value.periodStart, value.periodEnd, value.workingDaysPerWeek, value.absenceDeductionEnabled, value.notes ?? null]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "payroll_periods", entityId: result.insertId, action: "CREATE", newValues: value, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Periodo semanal de nómina creado.", payrollPeriodId: result.insertId, status: "DRAFT" });
  } catch (error) {
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "Ya existe un periodo de nómina con esas fechas." });
    return next(error);
  }
});

router.get("/periods/:id", requirePermission("payroll.read"), async (req, res, next) => {
  const periodId = idSchema.safeParse(req.params.id);
  if (!periodId.success) return res.status(400).json({ ok: false, message: "Periodo inválido." });
  try {
    const period = await loadPeriod(pool, periodId.data);
    if (!period) return res.status(404).json({ ok: false, message: "Periodo no encontrado." });
    const details = await loadDetails(pool, periodId.data);
    const [allocations] = await pool.execute(
      `SELECT lca.id, lca.payroll_detail_id AS payrollDetailId, lca.project_id AS projectId,
              p.project_code AS projectCode, lca.work_order_id AS workOrderId,
              lca.allocation_date AS allocationDate, lca.hours_allocated AS hoursAllocated,
              lca.amount, lca.notes
       FROM labor_cost_allocations lca INNER JOIN projects p ON p.id = lca.project_id
       INNER JOIN payroll_details pd ON pd.id = lca.payroll_detail_id
       WHERE pd.payroll_period_id = ? ORDER BY lca.id`, [periodId.data]
    );
    return res.json({ ok: true, payrollPeriod: period, details, laborCostAllocations: allocations });
  } catch (error) { return next(error); }
});

router.post("/periods/:id/calculate", requirePermission("payroll.manage"), async (req, res, next) => {
  const periodId = idSchema.safeParse(req.params.id);
  const parsed = calculateSchema.safeParse(req.body ?? {});
  if (!periodId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Solicitud de cálculo inválida.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const period = await loadPeriod(connection, periodId.data, true);
    if (!period) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Periodo no encontrado." }); }
    if (period.status !== "DRAFT") { await connection.rollback(); return res.status(409).json({ ok: false, message: "Solo se puede calcular o recalcular un periodo en estado DRAFT." }); }
    const [existingAllocations] = await connection.execute(
      `SELECT COUNT(*) AS total FROM labor_cost_allocations lca
       INNER JOIN payroll_details pd ON pd.id = lca.payroll_detail_id
       WHERE pd.payroll_period_id = ?`, [periodId.data]
    );
    if (Number(existingAllocations[0].total) > 0) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No se puede recalcular: existen costos de mano de obra ya asignados a proyectos." }); }
    await connection.execute("DELETE FROM payroll_details WHERE payroll_period_id = ?", [periodId.data]);
    const [employees] = await connection.execute(
      `SELECT id, weekly_salary FROM employees WHERE is_active = TRUE ORDER BY id`
    );
    if (!employees.length) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No hay empleados activos para calcular." }); }
    const details = [];
    for (const employee of employees) {
      const [absenceRows] = await connection.execute(
        `SELECT COUNT(DISTINCT attendance_date) AS absenceCount
         FROM attendance
         WHERE employee_id = ? AND attendance_date BETWEEN ? AND ?
           AND status = 'ABSENCE_UNJUSTIFIED'
           AND DAYOFWEEK(attendance_date) BETWEEN 2 AND 7`,
        [employee.id, period.periodStart, period.periodEnd]
      );
      const absenceCount = Number(absenceRows[0].absenceCount);
      const adjustmentRaw = parsed.data.otherAdjustments[String(employee.id)] ?? 0;
      const calculation = calculateWeeklyPayroll({
        weeklySalary: employee.weekly_salary,
        unjustifiedAbsences: absenceCount,
        workingDaysPerWeek: Number(period.workingDaysPerWeek),
        absenceDeductionEnabled: Boolean(period.absenceDeductionEnabled),
        otherAdjustments: adjustmentRaw
      });
      const [insertResult] = await connection.execute(
        `INSERT INTO payroll_details (payroll_period_id, employee_id, weekly_salary,
         payable_days, absence_count, absence_deduction, other_adjustments,
         gross_amount, net_amount, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'CALCULATED')`,
        [periodId.data, employee.id, calculation.weeklySalary, calculation.payableDays,
         calculation.absenceCount, calculation.absenceDeduction, calculation.otherAdjustments,
         calculation.grossAmount, calculation.netAmount]
      );
      details.push({ detailId: insertResult.insertId, employeeId: employee.id, ...calculation });
    }
    await writeAudit(connection, { userId: req.auth.userId, entityName: "payroll_periods", entityId: periodId.data, action: "CALCULATE", newValues: { employeeCount: details.length, workingDaysPerWeek: Number(period.workingDaysPerWeek), absenceDeductionEnabled: Boolean(period.absenceDeductionEnabled) }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Pre-nómina calculada.", payrollPeriodId: periodId.data, employeeCount: details.length, details, disclaimer: "Cálculo administrativo preliminar; no es una nómina fiscal ni sustituye la validación del contador o especialista laboral." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error instanceof RangeError) return res.status(400).json({ ok: false, message: error.message });
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/periods/:id/status", requirePermission("payroll.approve"), async (req, res, next) => {
  const periodId = idSchema.safeParse(req.params.id);
  const parsed = statusSchema.safeParse(req.body);
  if (!periodId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Estado de nómina inválido.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const nextStatus = parsed.data.status;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const period = await loadPeriod(connection, periodId.data, true);
    if (!period) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Periodo no encontrado." }); }
    const allowed = {
      DRAFT: ["REVIEW"],
      REVIEW: ["DRAFT", "APPROVED"],
      APPROVED: [],
      PAID: ["CLOSED"],
      CLOSED: []
    };
    if (!(allowed[period.status] || []).includes(nextStatus)) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: `Transición no permitida: ${period.status} -> ${nextStatus}.` });
    }
    if (nextStatus === "REVIEW") {
      const [countRows] = await connection.execute("SELECT COUNT(*) AS total FROM payroll_details WHERE payroll_period_id = ?", [periodId.data]);
      if (Number(countRows[0].total) === 0) { await connection.rollback(); return res.status(409).json({ ok: false, message: "Calcula la pre-nómina antes de enviarla a revisión." }); }
    }
    if (nextStatus === "APPROVED") {
      const [countRows] = await connection.execute("SELECT COUNT(*) AS total FROM payroll_details WHERE payroll_period_id = ?", [periodId.data]);
      if (Number(countRows[0].total) === 0) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No hay detalles de nómina para aprobar." }); }
      await connection.execute("UPDATE payroll_details SET status = 'APPROVED' WHERE payroll_period_id = ? AND status = 'CALCULATED'", [periodId.data]);
      await connection.execute("UPDATE payroll_periods SET approved_by = ?, approved_at = CURRENT_TIMESTAMP WHERE id = ?", [req.auth.userId, periodId.data]);
    }
    await connection.execute("UPDATE payroll_periods SET status = ? WHERE id = ?", [nextStatus, periodId.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "payroll_periods", entityId: periodId.data, action: "STATUS_CHANGE", oldValues: { status: period.status }, newValues: { status: nextStatus }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Estado del periodo actualizado.", previousStatus: period.status, status: nextStatus });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/details/:id/payment", requirePermission("payroll.manage"), async (req, res, next) => {
  const detailId = idSchema.safeParse(req.params.id);
  const parsed = paymentSchema.safeParse(req.body);
  if (!detailId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de pago inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT pd.id, pd.status AS detailStatus, pp.id AS periodId,
              pp.status AS periodStatus
       FROM payroll_details pd INNER JOIN payroll_periods pp ON pp.id = pd.payroll_period_id
       WHERE pd.id = ? LIMIT 1 FOR UPDATE`, [detailId.data]
    );
    const detail = rows[0];
    if (!detail) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Detalle de nómina no encontrado." }); }
    if (detail.periodStatus !== "APPROVED" || detail.detailStatus !== "APPROVED") {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: "Solo se puede registrar el pago de un detalle aprobado dentro de un periodo aprobado." });
    }
    await connection.execute(
      "UPDATE payroll_details SET status = 'PAID', paid_at = COALESCE(?, CURRENT_TIMESTAMP), payment_reference = ? WHERE id = ?",
      [normalizeDateTime(parsed.data.paidAt), parsed.data.paymentReference, detailId.data]
    );
    const [pendingRows] = await connection.execute(
      "SELECT COUNT(*) AS pending FROM payroll_details WHERE payroll_period_id = ? AND status <> 'PAID'", [detail.periodId]
    );
    if (Number(pendingRows[0].pending) === 0) {
      await connection.execute("UPDATE payroll_periods SET status = 'PAID' WHERE id = ? AND status = 'APPROVED'", [detail.periodId]);
    }
    await writeAudit(connection, { userId: req.auth.userId, entityName: "payroll_details", entityId: detailId.data, action: "PAYMENT_RECORDED", newValues: parsed.data, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Pago de nómina registrado.", payrollDetailId: detailId.data, periodStatus: Number(pendingRows[0].pending) === 0 ? "PAID" : "APPROVED", pendingDetails: Number(pendingRows[0].pending) });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.post("/details/:id/allocations", requirePermission("labor_costs.allocate"), async (req, res, next) => {
  const detailId = idSchema.safeParse(req.params.id);
  const parsed = allocationSchema.safeParse(req.body);
  if (!detailId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de asignación de mano de obra inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const value = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [detailRows] = await connection.execute(
      `SELECT pd.*, pp.status AS periodStatus FROM payroll_details pd
       INNER JOIN payroll_periods pp ON pp.id = pd.payroll_period_id
       WHERE pd.id = ? LIMIT 1 FOR UPDATE`, [detailId.data]
    );
    const detail = detailRows[0];
    if (!detail) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Detalle de nómina no encontrado." }); }
    if (!["APPROVED", "PAID"].includes(detail.status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "Solo se asigna a proyectos mano de obra de detalles aprobados o pagados." }); }
    const [projectRows] = await connection.execute("SELECT id FROM projects WHERE id = ? LIMIT 1", [value.projectId]);
    if (!projectRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    if (value.workOrderId) {
      const [orders] = await connection.execute("SELECT id FROM work_orders WHERE id = ? AND project_id = ? LIMIT 1", [value.workOrderId, value.projectId]);
      if (!orders.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "La orden de trabajo no pertenece al proyecto." }); }
    }
    const [categoryRows] = await connection.execute("SELECT id FROM cost_categories WHERE code = 'LABOR' AND is_active = TRUE LIMIT 1");
    if (!categoryRows.length) { await connection.rollback(); return res.status(500).json({ ok: false, message: "No existe la categoría LABOR. Ejecuta los catálogos iniciales." }); }
    const [allocationRows] = await connection.execute("SELECT COALESCE(SUM(amount),0) AS allocated, COUNT(*) AS lineCount FROM labor_cost_allocations WHERE payroll_detail_id = ?", [detailId.data]);
    const allocated = Number(allocationRows[0].allocated);
    if (allocated + value.amount > Number(detail.gross_amount) + 0.001) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: "La asignación excede el costo bruto disponible del trabajador para el periodo.", grossAmount: Number(detail.gross_amount), alreadyAllocated: allocated, requested: value.amount });
    }
    const lineNumber = Number(allocationRows[0].lineCount) + 1;
    const description = `Mano de obra - nómina ${detail.payroll_period_id} - empleado ${detail.employee_id}`;
    const [costResult] = await connection.execute(
      `INSERT INTO project_cost_entries (project_id, work_order_id, category_id, cost_date,
       description, quantity, unit, unit_cost, amount, currency, source_module,
       source_record_id, line_number, status, created_by)
       VALUES (?, ?, ?, ?, ?, 1, 'SERVICIO', ?, ?, 'MXN', 'PAYROLL_ALLOCATION', ?, ?, 'RECOGNIZED', ?)`,
      [value.projectId, value.workOrderId ?? null, categoryRows[0].id, value.allocationDate,
       description, value.amount, value.amount, detailId.data, lineNumber, req.auth.userId]
    );
    const [allocationResult] = await connection.execute(
      `INSERT INTO labor_cost_allocations (payroll_detail_id, project_id, work_order_id,
       allocation_date, hours_allocated, amount, cost_entry_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [detailId.data, value.projectId, value.workOrderId ?? null, value.allocationDate,
       value.hoursAllocated ?? null, value.amount, costResult.insertId, value.notes ?? null]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "labor_cost_allocations", entityId: allocationResult.insertId, action: "CREATE", newValues: { ...value, payrollDetailId: detailId.data, costEntryId: costResult.insertId }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Costo de mano de obra asignado al proyecto.", allocationId: allocationResult.insertId, costEntryId: costResult.insertId, amount: roundMoney(value.amount), totalAllocated: roundMoney(allocated + value.amount), remainingAllocable: roundMoney(Number(detail.gross_amount) - allocated - value.amount) });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

export default router;
