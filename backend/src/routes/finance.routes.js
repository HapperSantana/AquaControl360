import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { calculateOutstanding, calculateBudgetVariance, calculateProjectProfitability, roundMoney } from "../utils/finance-calculations.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const positive = (max = 999999999999.99) => z.coerce.number().finite().positive().max(max);
const nonNegative = (max = 999999999999.99) => z.coerce.number().finite().min(0).max(max);
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const currencySchema = z.string().trim().length(3).default("MXN").transform((value) => value.toUpperCase());

function isDuplicate(error) { return error?.code === "ER_DUP_ENTRY"; }
function toNumber(value) { return Number(value ?? 0); }
function pagination(query) {
  const page = Math.max(1, Number.parseInt(query.page || "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize || "20", 10) || 20));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

const budgetLineSchema = z.object({
  categoryCode: z.string().trim().min(2).max(40),
  description: z.string().trim().min(3).max(255),
  quantity: positive(999999999).nullable().optional(),
  unit: z.string().trim().min(1).max(30).nullable().optional(),
  unitCost: nonNegative(999999999.9999).nullable().optional(),
  lineAmount: nonNegative(999999999999.99).optional()
}).strict().superRefine((value, ctx) => {
  if (value.lineAmount === undefined && (value.quantity == null || value.unitCost == null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lineAmount"], message: "Indica lineAmount o proporciona quantity y unitCost." });
  }
});
const budgetSchema = z.object({
  budgetDate: dateSchema.optional(),
  notes: optionalText(12000),
  lines: z.array(budgetLineSchema).min(1).max(200)
}).strict();

const expenseSchema = z.object({
  wellId: idSchema.nullable().optional(),
  workOrderId: idSchema.nullable().optional(),
  categoryCode: z.string().trim().min(2).max(40),
  costDate: dateSchema,
  description: z.string().trim().min(3).max(255),
  quantity: positive(999999999).nullable().optional(),
  unit: z.string().trim().min(1).max(30).nullable().optional(),
  unitCost: nonNegative(999999999.9999).nullable().optional(),
  amount: positive(999999999999.99),
  supplierId: idSchema.nullable().optional(),
  expenseNumber: optionalText(50),
  notes: optionalText(12000)
}).strict();

const supplierInvoiceLineSchema = z.object({
  costEntryId: idSchema.nullable().optional(),
  description: z.string().trim().min(3).max(255),
  quantity: positive(999999999).nullable().optional(),
  unitPrice: nonNegative(999999999.9999).nullable().optional(),
  lineAmount: nonNegative(999999999999.99)
}).strict();
const supplierInvoiceSchema = z.object({
  supplierId: idSchema,
  invoiceNumber: z.string().trim().min(1).max(80),
  issueDate: dateSchema,
  dueDate: dateSchema.nullable().optional(),
  currency: currencySchema,
  subtotal: nonNegative(999999999999.99).default(0),
  taxAmount: nonNegative(999999999999.99).default(0),
  totalAmount: positive(999999999999.99),
  notes: optionalText(12000),
  lines: z.array(supplierInvoiceLineSchema).min(1).max(200)
}).strict().superRefine((value, ctx) => {
  const sum = roundMoney(value.lines.reduce((total, line) => total + line.lineAmount, 0));
  if (Math.abs(sum - value.subtotal) > 0.01) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["subtotal"], message: `El subtotal debe coincidir con la suma de conceptos (${sum.toFixed(2)}).` });
  }
  if (Math.abs(roundMoney(value.subtotal + value.taxAmount) - value.totalAmount) > 0.01) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["totalAmount"], message: "El total debe ser igual a subtotal más impuestos." });
  }
  if (value.dueDate && value.dueDate < value.issueDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dueDate"], message: "La fecha de vencimiento no puede ser anterior a la emisión." });
  }
});
const invoicePaymentSchema = z.object({
  paymentDate: dateSchema,
  amount: positive(999999999999.99),
  paymentMethod: z.string().trim().min(2).max(40),
  bankReference: optionalText(120)
}).strict();
const receivableSchema = z.object({
  customerId: idSchema,
  projectId: idSchema,
  description: z.string().trim().min(3).max(255),
  issueDate: dateSchema,
  dueDate: dateSchema.nullable().optional(),
  amount: positive(999999999999.99)
}).strict().superRefine((value, ctx) => {
  if (value.dueDate && value.dueDate < value.issueDate) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dueDate"], message: "El vencimiento no puede ser anterior a la emisión." });
});
const customerPaymentSchema = z.object({
  customerId: idSchema,
  projectId: idSchema.nullable().optional(),
  paymentDate: dateSchema,
  amount: positive(999999999999.99),
  paymentMethod: z.string().trim().min(2).max(40).default("TRANSFER"),
  bankReference: optionalText(120),
  bankAccountLabel: optionalText(100),
  notes: optionalText(12000),
  allocations: z.array(z.object({ receivableId: idSchema, amountApplied: positive(999999999999.99) }).strict()).max(100).default([])
}).strict().superRefine((value, ctx) => {
  const ids = value.allocations.map((item) => item.receivableId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["allocations"], message: "No repitas una cuenta por cobrar en el mismo pago." });
  const allocated = roundMoney(value.allocations.reduce((sum, item) => sum + item.amountApplied, 0));
  if (allocated - value.amount > 0.001) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["allocations"], message: "Las aplicaciones no pueden superar el importe recibido." });
});
const allocationSchema = z.object({ receivableId: idSchema, amountApplied: positive(999999999999.99) }).strict();
const customerInvoiceSchema = z.object({
  customerId: idSchema,
  projectId: idSchema,
  receivableId: idSchema.nullable().optional(),
  requestDate: dateSchema,
  notes: optionalText(12000)
}).strict();
const customerInvoiceStatusSchema = z.object({
  billingStatus: z.enum(["PREPARING", "ISSUED", "CANCELLED"]),
  issueDate: dateSchema.optional(),
  cfdiUuid: z.string().uuid().nullable().optional(),
  subtotal: nonNegative(999999999999.99).optional(),
  taxAmount: nonNegative(999999999999.99).optional(),
  totalAmount: nonNegative(999999999999.99).optional(),
  notes: optionalText(12000)
}).strict();

async function getCostCategory(executor, code) {
  const [rows] = await executor.execute("SELECT id, code, name, cost_class AS costClass FROM cost_categories WHERE code = ? AND is_active = TRUE LIMIT 1", [code]);
  return rows[0] || null;
}
async function getBudget(executor, id, withLines = true) {
  const [rows] = await executor.execute(
    `SELECT b.id, b.project_id AS projectId, p.project_code AS projectCode, b.version_number AS versionNumber,
            b.budget_date AS budgetDate, b.total_amount AS totalAmount, b.status, b.approved_by AS approvedBy,
            b.approved_at AS approvedAt, b.notes, b.created_at AS createdAt
     FROM project_budgets b INNER JOIN projects p ON p.id = b.project_id WHERE b.id = ? LIMIT 1`, [id]
  );
  if (!rows.length) return null;
  if (!withLines) return rows[0];
  const [lines] = await executor.execute(
    `SELECT bl.id, bl.category_id AS categoryId, cc.code AS categoryCode, cc.name AS categoryName,
            bl.description, bl.quantity, bl.unit, bl.unit_cost AS unitCost, bl.line_amount AS lineAmount
     FROM project_budget_lines bl INNER JOIN cost_categories cc ON cc.id = bl.category_id
     WHERE bl.budget_id = ? ORDER BY bl.id`, [id]
  );
  return { ...rows[0], lines };
}
async function prepareBudgetLines(executor, lines) {
  const prepared = [];
  for (const line of lines) {
    const category = await getCostCategory(executor, line.categoryCode);
    if (!category) throw Object.assign(new Error(`La categoría de costo ${line.categoryCode} no existe o está inactiva.`), { status: 400 });
    const amount = line.lineAmount !== undefined ? line.lineAmount : roundMoney(Number(line.quantity) * Number(line.unitCost));
    prepared.push({ ...line, categoryId: category.id, amount: roundMoney(amount) });
  }
  return prepared;
}
async function insertBudgetLines(executor, budgetId, lines) {
  for (const line of lines) {
    await executor.execute(
      `INSERT INTO project_budget_lines (budget_id, category_id, description, quantity, unit, unit_cost, line_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [budgetId, line.categoryId, line.description, line.quantity ?? null, line.unit ?? null, line.unitCost ?? null, line.amount]
    );
  }
}
async function getInvoiceBalance(executor, invoiceId, lock = false) {
  const [rows] = await executor.execute(
    `SELECT si.id, si.supplier_id AS supplierId, si.invoice_number AS invoiceNumber,
            si.issue_date AS issueDate, si.due_date AS dueDate, si.total_amount AS totalAmount,
            si.currency, si.status, COALESCE(SUM(sip.amount),0) AS paidAmount
     FROM supplier_invoices si LEFT JOIN supplier_invoice_payments sip ON sip.supplier_invoice_id = si.id
     WHERE si.id = ? GROUP BY si.id${lock ? " FOR UPDATE" : ""}`,
    [invoiceId]
  );
  if (!rows.length) return null;
  const row = rows[0];
  return { ...row, totalAmount: toNumber(row.totalAmount), paidAmount: toNumber(row.paidAmount), balance: calculateOutstanding(row.totalAmount, row.paidAmount) };
}
async function recalculateReceivableStatus(executor, receivableId) {
  const [rows] = await executor.execute(
    `SELECT cr.amount, cr.status, COALESCE(SUM(cpa.amount_applied),0) AS applied
     FROM customer_receivables cr LEFT JOIN customer_payment_allocations cpa ON cpa.receivable_id = cr.id
     WHERE cr.id = ? GROUP BY cr.id`, [receivableId]
  );
  if (!rows.length) return null;
  if (rows[0].status === "CANCELLED") return "CANCELLED";
  const amount = toNumber(rows[0].amount);
  const applied = toNumber(rows[0].applied);
  const status = applied <= 0 ? "OPEN" : applied + 0.001 >= amount ? "PAID" : "PARTIALLY_PAID";
  await executor.execute("UPDATE customer_receivables SET status = ? WHERE id = ?", [status, receivableId]);
  return status;
}
async function applyPaymentAllocation(executor, payment, receivableId, amount) {
  const [receivableRows] = await executor.execute(
    `SELECT cr.id, cr.customer_id AS customerId, cr.project_id AS projectId, cr.amount, cr.status
     FROM customer_receivables cr WHERE cr.id = ? LIMIT 1 FOR UPDATE`, [receivableId]
  );
  const receivable = receivableRows[0];
  if (!receivable || Number(receivable.customerId) !== Number(payment.customerId)) {
    throw Object.assign(new Error("La cuenta por cobrar no existe o pertenece a otro cliente."), { status: 400 });
  }
  if (receivable.status === "CANCELLED") throw Object.assign(new Error("No se puede aplicar un pago a una cuenta cancelada."), { status: 409 });
  if (payment.projectId && Number(payment.projectId) !== Number(receivable.projectId)) {
    throw Object.assign(new Error("La cuenta por cobrar no pertenece al proyecto del pago."), { status: 400 });
  }
  const [appliedRows] = await executor.execute("SELECT COALESCE(SUM(amount_applied),0) AS applied FROM customer_payment_allocations WHERE receivable_id = ?", [receivableId]);
  const outstanding = calculateOutstanding(receivable.amount, appliedRows[0].applied);
  if (amount > outstanding + 0.001) {
    throw Object.assign(new Error(`La aplicación excede el saldo pendiente de la cuenta por cobrar ${receivableId}.`), { status: 409, details: { outstanding, requested: amount } });
  }
  const [existingAllocations] = await executor.execute(
    "SELECT id, amount_applied AS amountApplied FROM customer_payment_allocations WHERE customer_payment_id = ? AND receivable_id = ? LIMIT 1 FOR UPDATE",
    [payment.id, receivableId]
  );
  let allocationId;
  if (existingAllocations.length) {
    allocationId = existingAllocations[0].id;
    await executor.execute("UPDATE customer_payment_allocations SET amount_applied = amount_applied + ? WHERE id = ?", [amount, allocationId]);
  } else {
    const [insertResult] = await executor.execute(
      "INSERT INTO customer_payment_allocations (customer_payment_id, receivable_id, amount_applied) VALUES (?, ?, ?)",
      [payment.id, receivableId, amount]
    );
    allocationId = insertResult.insertId;
  }
  const status = await recalculateReceivableStatus(executor, receivableId);
  return { allocationId, receivableId, amountApplied: roundMoney(amount), status, outstandingAfter: roundMoney(outstanding - amount) };
}

// ---------------- Dashboard and project profitability ----------------
router.get("/dashboard", requirePermission("finance.dashboard.read"), async (req, res, next) => {
  const fromDate = req.query.fromDate ? dateSchema.safeParse(req.query.fromDate) : null;
  const toDate = req.query.toDate ? dateSchema.safeParse(req.query.toDate) : null;
  if (fromDate && !fromDate.success) return res.status(400).json({ ok: false, message: "fromDate inválida." });
  if (toDate && !toDate.success) return res.status(400).json({ ok: false, message: "toDate inválida." });
  const from = fromDate?.data ?? "1000-01-01";
  const to = toDate?.data ?? "9999-12-31";
  try {
    const [costRows] = await pool.execute(
      `SELECT COALESCE(SUM(amount),0) AS recognizedCosts FROM project_cost_entries
       WHERE status = 'RECOGNIZED' AND cost_date BETWEEN ? AND ?`, [from, to]
    );
    const [payableRows] = await pool.execute(
      `SELECT COUNT(*) AS invoiceCount, COALESCE(SUM(si.total_amount - COALESCE(p.paid,0)),0) AS outstanding
       FROM supplier_invoices si
       LEFT JOIN (SELECT supplier_invoice_id, SUM(amount) AS paid FROM supplier_invoice_payments GROUP BY supplier_invoice_id) p
         ON p.supplier_invoice_id = si.id
       WHERE si.status NOT IN ('PAID','CANCELLED') AND si.issue_date BETWEEN ? AND ?`, [from, to]
    );
    const [overduePayableRows] = await pool.execute(
      `SELECT COALESCE(SUM(si.total_amount - COALESCE(p.paid,0)),0) AS overdue
       FROM supplier_invoices si
       LEFT JOIN (SELECT supplier_invoice_id, SUM(amount) AS paid FROM supplier_invoice_payments GROUP BY supplier_invoice_id) p
         ON p.supplier_invoice_id = si.id
       WHERE si.status NOT IN ('PAID','CANCELLED') AND si.due_date < CURDATE() AND si.due_date IS NOT NULL`, []
    );
    const [receivableRows] = await pool.execute(
      `SELECT COUNT(*) AS receivableCount,
              COALESCE(SUM(cr.amount - COALESCE(a.applied,0)),0) AS outstanding
       FROM customer_receivables cr
       LEFT JOIN (SELECT receivable_id, SUM(amount_applied) AS applied FROM customer_payment_allocations GROUP BY receivable_id) a
         ON a.receivable_id = cr.id
       WHERE cr.status NOT IN ('PAID','CANCELLED') AND cr.issue_date BETWEEN ? AND ?`, [from, to]
    );
    const [overdueReceivableRows] = await pool.execute(
      `SELECT COALESCE(SUM(cr.amount - COALESCE(a.applied,0)),0) AS overdue
       FROM customer_receivables cr
       LEFT JOIN (SELECT receivable_id, SUM(amount_applied) AS applied FROM customer_payment_allocations GROUP BY receivable_id) a
         ON a.receivable_id = cr.id
       WHERE cr.status NOT IN ('PAID','CANCELLED') AND cr.due_date < CURDATE() AND cr.due_date IS NOT NULL`, []
    );
    const [cashRows] = await pool.execute(
      `SELECT
        (SELECT COALESCE(SUM(amount),0) FROM customer_payments WHERE payment_date BETWEEN ? AND ?) AS customerCollections,
        (SELECT COALESCE(SUM(amount),0) FROM supplier_invoice_payments WHERE payment_date BETWEEN ? AND ?) AS supplierPayments,
        (SELECT COALESCE(SUM(amount),0) FROM manual_expense_payments WHERE payment_date BETWEEN ? AND ?) AS manualExpensePayments,
        (SELECT COALESCE(SUM(pd.net_amount),0) FROM payroll_details pd WHERE pd.status = 'PAID' AND DATE(pd.paid_at) BETWEEN ? AND ?) AS payrollPayments`,
      [from, to, from, to, from, to, from, to]
    );
    const cashIn = toNumber(cashRows[0].customerCollections);
    const cashOut = toNumber(cashRows[0].supplierPayments) + toNumber(cashRows[0].manualExpensePayments) + toNumber(cashRows[0].payrollPayments);
    return res.json({ ok: true, period: { fromDate: fromDate?.data ?? null, toDate: toDate?.data ?? null }, kpis: {
      recognizedCosts: roundMoney(costRows[0].recognizedCosts), openPayables: roundMoney(payableRows[0].outstanding),
      payableInvoices: Number(payableRows[0].invoiceCount), overduePayables: roundMoney(overduePayableRows[0].overdue),
      openReceivables: roundMoney(receivableRows[0].outstanding), receivables: Number(receivableRows[0].receivableCount),
      overdueReceivables: roundMoney(overdueReceivableRows[0].overdue), customerCollections: roundMoney(cashIn),
      supplierPayments: roundMoney(cashRows[0].supplierPayments), manualExpensePayments: roundMoney(cashRows[0].manualExpensePayments),
      payrollPayments: roundMoney(cashRows[0].payrollPayments), cashOut: roundMoney(cashOut), netCashFlow: roundMoney(cashIn - cashOut)
    } });
  } catch (error) { return next(error); }
});

router.get("/projects/:projectId/summary", requirePermission("finance.projects.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [projectRows] = await pool.execute(
      `SELECT p.id, p.project_code AS projectCode, p.name, p.status, p.contracted_amount AS contractedAmount,
              c.business_name AS customerName
       FROM projects p INNER JOIN customers c ON c.id = p.customer_id WHERE p.id = ? LIMIT 1`, [projectId.data]
    );
    if (!projectRows.length) return res.status(404).json({ ok: false, message: "Proyecto no encontrado." });
    const [costRows] = await pool.execute(
      `SELECT COALESCE(SUM(amount),0) AS recognizedCosts FROM project_cost_entries
       WHERE project_id = ? AND status = 'RECOGNIZED'`, [projectId.data]
    );
    const [budgetRows] = await pool.execute(
      `SELECT id, version_number AS versionNumber, total_amount AS totalAmount, status
       FROM project_budgets WHERE project_id = ? AND status = 'APPROVED' ORDER BY version_number DESC LIMIT 1`, [projectId.data]
    );
    const [revenueRows] = await pool.execute(
      `SELECT COALESCE(SUM(amount),0) AS receivablesAmount FROM customer_receivables
       WHERE project_id = ? AND status <> 'CANCELLED'`, [projectId.data]
    );
    const [collectionRows] = await pool.execute(
      `SELECT
         (SELECT COALESCE(SUM(cp.amount),0) FROM customer_payments cp WHERE cp.project_id = ?) +
         (SELECT COALESCE(SUM(cpa.amount_applied),0)
          FROM customer_payment_allocations cpa
          INNER JOIN customer_payments cp ON cp.id = cpa.customer_payment_id
          INNER JOIN customer_receivables cr ON cr.id = cpa.receivable_id
          WHERE cp.project_id IS NULL AND cr.project_id = ?) AS collections`,
      [projectId.data, projectId.data]
    );
    const [payableRows] = await pool.execute(
      `SELECT COALESCE(SUM(
         GREATEST(si.total_amount - COALESCE(paid.paid,0),0) * project_lines.project_line_amount / NULLIF(project_lines.subtotal_lines,0)
       ),0) AS outstanding
       FROM supplier_invoices si
       INNER JOIN (
         SELECT sil.supplier_invoice_id, SUM(sil.line_amount) AS subtotal_lines,
                SUM(CASE WHEN pce.project_id = ? THEN sil.line_amount ELSE 0 END) AS project_line_amount
         FROM supplier_invoice_lines sil
         LEFT JOIN project_cost_entries pce ON pce.id = sil.cost_entry_id
         GROUP BY sil.supplier_invoice_id
       ) project_lines ON project_lines.supplier_invoice_id = si.id
       LEFT JOIN (SELECT supplier_invoice_id, SUM(amount) AS paid FROM supplier_invoice_payments GROUP BY supplier_invoice_id) paid
         ON paid.supplier_invoice_id = si.id
       WHERE si.status NOT IN ('PAID','CANCELLED') AND project_lines.project_line_amount > 0`, [projectId.data]
    );
    const [appliedRows] = await pool.execute(
      `SELECT COALESCE(SUM(cpa.amount_applied),0) AS applied
       FROM customer_payment_allocations cpa
       INNER JOIN customer_payments cp ON cp.id = cpa.customer_payment_id
       INNER JOIN customer_receivables cr ON cr.id = cpa.receivable_id
       WHERE cr.project_id = ?`, [projectId.data]
    );
    const [metersRows] = await pool.execute(
      `SELECT COALESCE(SUM(dl.meters_drilled),0) AS metersDrilled
       FROM drilling_logs dl INNER JOIN work_orders wo ON wo.id = dl.work_order_id WHERE wo.project_id = ?`, [projectId.data]
    );
    const [costCategoryRows] = await pool.execute(
      `SELECT cc.code AS categoryCode, cc.name AS categoryName, SUM(pce.amount) AS amount
       FROM project_cost_entries pce INNER JOIN cost_categories cc ON cc.id = pce.category_id
       WHERE pce.project_id = ? AND pce.status = 'RECOGNIZED'
       GROUP BY cc.id ORDER BY amount DESC`, [projectId.data]
    );
    const contracted = projectRows[0].contractedAmount == null
  ? null
  : toNumber(projectRows[0].contractedAmount);
    const costs = toNumber(costRows[0].recognizedCosts);
    const budget = toNumber(budgetRows[0]?.totalAmount);
    const receivables = toNumber(revenueRows[0].receivablesAmount);
    const applied = toNumber(appliedRows[0].applied);
    const collections = toNumber(collectionRows[0].collections);
    const meters = toNumber(metersRows[0].metersDrilled);
    const profit = calculateProjectProfitability(contracted, costs);
    return res.json({ ok: true, project: projectRows[0], summary: {
      contractedAmount: contracted == null ? null : roundMoney(contracted), approvedBudget: roundMoney(budget), recognizedCosts: roundMoney(costs),
      budgetVariance: budget > 0 ? calculateBudgetVariance(budget, costs) : null,
      costPerDrilledMeter: meters > 0 ? roundMoney(costs / meters) : null,
      metersDrilled: meters,
      receivablesCreated: roundMoney(receivables), collectionsReceivedForProject: roundMoney(collections),
      collectionsApplied: roundMoney(applied), receivablesOutstanding: calculateOutstanding(receivables, applied),
      unappliedCustomerPayments: roundMoney(Math.max(0, collections - applied)),
      projectSupplierPayablesOutstanding: roundMoney(payableRows[0].outstanding),
      projectedProfit: profit.profit, projectedMarginPercent: profit.marginPercent,
      profitBasis: "contracted_amount - recognized project costs; not a statutory accounting profit"
    }, costsByCategory: costCategoryRows.map((row) => ({ ...row, amount: roundMoney(row.amount) })) });
  } catch (error) { return next(error); }
});

router.get("/projects/:projectId/costs", requirePermission("finance.projects.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const from = req.query.fromDate ? dateSchema.safeParse(req.query.fromDate) : null;
  const to = req.query.toDate ? dateSchema.safeParse(req.query.toDate) : null;
  if (!projectId.success || (from && !from.success) || (to && !to.success)) return res.status(400).json({ ok: false, message: "Parámetros de consulta inválidos." });
  try {
    const [rows] = await pool.execute(
      `SELECT pce.id, pce.cost_date AS costDate, pce.description, pce.quantity, pce.unit,
              pce.unit_cost AS unitCost, pce.amount, pce.currency, pce.source_module AS sourceModule,
              pce.source_record_id AS sourceRecordId, pce.status, cc.code AS categoryCode, cc.name AS categoryName,
              pce.well_id AS wellId, pce.work_order_id AS workOrderId, u.full_name AS createdBy
       FROM project_cost_entries pce INNER JOIN cost_categories cc ON cc.id = pce.category_id
       INNER JOIN users u ON u.id = pce.created_by
       WHERE pce.project_id = ? AND (? IS NULL OR pce.cost_date >= ?) AND (? IS NULL OR pce.cost_date <= ?)
       ORDER BY pce.cost_date DESC, pce.id DESC LIMIT 1000`,
      [projectId.data, from?.data ?? null, from?.data ?? null, to?.data ?? null, to?.data ?? null]
    );
    return res.json({ ok: true, costs: rows.map((row) => ({ ...row, amount: roundMoney(row.amount) })) });
  } catch (error) { return next(error); }
});

// ---------------- Budgets ----------------
router.get("/projects/:projectId/budgets", requirePermission("finance.projects.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT id, project_id AS projectId, version_number AS versionNumber, budget_date AS budgetDate,
              total_amount AS totalAmount, status, approved_by AS approvedBy, approved_at AS approvedAt, notes
       FROM project_budgets WHERE project_id = ? ORDER BY version_number DESC`, [projectId.data]
    );
    return res.json({ ok: true, budgets: rows });
  } catch (error) { return next(error); }
});
router.post("/projects/:projectId/budgets", requirePermission("finance.budgets.manage"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = budgetSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de presupuesto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [projects] = await connection.execute("SELECT id FROM projects WHERE id = ? LIMIT 1 FOR UPDATE", [projectId.data]);
    if (!projects.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    const lines = await prepareBudgetLines(connection, parsed.data.lines);
    const [versions] = await connection.execute("SELECT COALESCE(MAX(version_number),0) AS lastVersion FROM project_budgets WHERE project_id = ?", [projectId.data]);
    const version = Number(versions[0].lastVersion) + 1;
    const total = roundMoney(lines.reduce((sum, line) => sum + line.amount, 0));
    const [result] = await connection.execute(
      `INSERT INTO project_budgets (project_id, version_number, budget_date, total_amount, status, notes)
       VALUES (?, ?, COALESCE(?, CURDATE()), ?, 'DRAFT', ?)`,
      [projectId.data, version, parsed.data.budgetDate ?? null, total, parsed.data.notes ?? null]
    );
    await insertBudgetLines(connection, result.insertId, lines);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "project_budgets", entityId: result.insertId, action: "CREATE", newValues: { projectId: projectId.data, version, total, lineCount: lines.length }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Presupuesto creado en borrador.", budgetId: result.insertId, versionNumber: version, totalAmount: total, status: "DRAFT" });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); return next(error); }
  finally { connection?.release(); }
});
router.get("/budgets/:id", requirePermission("finance.projects.read"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ ok: false, message: "Presupuesto inválido." });
  try { const budget = await getBudget(pool, id.data); if (!budget) return res.status(404).json({ ok: false, message: "Presupuesto no encontrado." }); return res.json({ ok: true, budget }); }
  catch (error) { return next(error); }
});
router.put("/budgets/:id", requirePermission("finance.budgets.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = budgetSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de presupuesto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, project_id FROM project_budgets WHERE id = ? LIMIT 1 FOR UPDATE", [id.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Presupuesto no encontrado." }); }
    const [fullRows] = await connection.execute("SELECT status FROM project_budgets WHERE id = ?", [id.data]);
    if (fullRows[0].status !== "DRAFT") { await connection.rollback(); return res.status(409).json({ ok: false, message: "Solo se pueden editar presupuestos en DRAFT." }); }
    const lines = await prepareBudgetLines(connection, parsed.data.lines);
    const total = roundMoney(lines.reduce((sum, line) => sum + line.amount, 0));
    await connection.execute("DELETE FROM project_budget_lines WHERE budget_id = ?", [id.data]);
    await insertBudgetLines(connection, id.data, lines);
    await connection.execute("UPDATE project_budgets SET budget_date = COALESCE(?, budget_date), total_amount = ?, notes = ? WHERE id = ?", [parsed.data.budgetDate ?? null, total, parsed.data.notes ?? null, id.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "project_budgets", entityId: id.data, action: "UPDATE_DRAFT", newValues: { totalAmount: total, lineCount: lines.length }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Presupuesto borrador actualizado.", budgetId: id.data, totalAmount: total });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); return next(error); }
  finally { connection?.release(); }
});
router.patch("/budgets/:id/status", requirePermission("finance.budgets.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = z.object({ status: z.enum(["APPROVED"]) }).strict().safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Estado de presupuesto inválido." });
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, project_id AS projectId, status FROM project_budgets WHERE id = ? LIMIT 1 FOR UPDATE", [id.data]);
    const budget = rows[0];
    if (!budget) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Presupuesto no encontrado." }); }
    if (budget.status !== "DRAFT") { await connection.rollback(); return res.status(409).json({ ok: false, message: `Transición no permitida: ${budget.status} -> APPROVED.` }); }
    const [lineRows] = await connection.execute("SELECT COUNT(*) AS total FROM project_budget_lines WHERE budget_id = ?", [id.data]);
    if (Number(lineRows[0].total) === 0) { await connection.rollback(); return res.status(409).json({ ok: false, message: "El presupuesto necesita al menos una partida." }); }
    await connection.execute("UPDATE project_budgets SET status = 'SUPERSEDED' WHERE project_id = ? AND status = 'APPROVED'", [budget.projectId]);
    await connection.execute("UPDATE project_budgets SET status = 'APPROVED', approved_by = ?, approved_at = CURRENT_TIMESTAMP WHERE id = ?", [req.auth.userId, id.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "project_budgets", entityId: id.data, action: "APPROVE", oldValues: { status: "DRAFT" }, newValues: { status: "APPROVED" }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Presupuesto aprobado.", budgetId: id.data, status: "APPROVED" });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); return next(error); }
  finally { connection?.release(); }
});

// ---------------- Manual project costs ----------------
router.post("/projects/:projectId/costs", requirePermission("finance.costs.manage"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  const parsed = expenseSchema.safeParse(req.body);
  if (!projectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de gasto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const value = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [projects] = await connection.execute("SELECT id FROM projects WHERE id = ? LIMIT 1 FOR UPDATE", [projectId.data]);
    if (!projects.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    if (value.wellId) {
      const [wells] = await connection.execute("SELECT id FROM wells WHERE id = ? AND project_id = ? LIMIT 1", [value.wellId, projectId.data]);
      if (!wells.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El pozo no pertenece al proyecto." }); }
    }
    if (value.workOrderId) {
      const [orders] = await connection.execute("SELECT id FROM work_orders WHERE id = ? AND project_id = ? LIMIT 1", [value.workOrderId, projectId.data]);
      if (!orders.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "La orden de trabajo no pertenece al proyecto." }); }
    }
    if (value.supplierId) {
      const [suppliers] = await connection.execute("SELECT id FROM suppliers WHERE id = ? AND is_active = TRUE LIMIT 1", [value.supplierId]);
      if (!suppliers.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "Proveedor inexistente o inactivo." }); }
    }
    const category = await getCostCategory(connection, value.categoryCode);
    if (!category) { await connection.rollback(); return res.status(400).json({ ok: false, message: "Categoría de costo inexistente o inactiva." }); }
    const amount = roundMoney(value.amount);
    const [costResult] = await connection.execute(
      `INSERT INTO project_cost_entries (project_id, well_id, work_order_id, category_id, cost_date, description,
       quantity, unit, unit_cost, amount, currency, source_module, source_record_id, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MXN', 'FINANCE_MANUAL', NULL, 'RECOGNIZED', ?)`,
      [projectId.data, value.wellId ?? null, value.workOrderId ?? null, category.id, value.costDate, value.description,
       value.quantity ?? null, value.unit ?? null, value.unitCost ?? null, amount, req.auth.userId]
    );
    const [manualResult] = await connection.execute(
      `INSERT INTO manual_expenses (cost_entry_id, supplier_id, expense_number, payment_status, receipt_path, notes)
       VALUES (?, ?, ?, 'UNPAID', NULL, ?)`,
      [costResult.insertId, value.supplierId ?? null, value.expenseNumber ?? null, value.notes ?? null]
    );
    await connection.execute("UPDATE project_cost_entries SET source_record_id = ? WHERE id = ?", [manualResult.insertId, costResult.insertId]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "project_cost_entries", entityId: costResult.insertId, action: "MANUAL_COST_CREATE", newValues: { projectId: projectId.data, categoryCode: value.categoryCode, amount, supplierId: value.supplierId ?? null, manualExpenseId: manualResult.insertId }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Gasto registrado y reconocido en el proyecto.", costEntryId: costResult.insertId, manualExpenseId: manualResult.insertId, amount, currency: "MXN", paymentStatus: "UNPAID" });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); return next(error); }
  finally { connection?.release(); }
});

router.get("/projects/:projectId/expenses", requirePermission("finance.projects.read"), async (req, res, next) => {
  const projectId = idSchema.safeParse(req.params.projectId);
  if (!projectId.success) return res.status(400).json({ ok: false, message: "Proyecto inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT pce.id AS costEntryId, pce.cost_date AS costDate, pce.description, pce.amount,
              pce.currency, pce.source_module AS sourceModule, cc.code AS categoryCode, cc.name AS categoryName,
              me.id AS manualExpenseId, me.expense_number AS expenseNumber, me.payment_status AS paymentStatus,
              s.business_name AS supplierName
       FROM project_cost_entries pce INNER JOIN cost_categories cc ON cc.id = pce.category_id
       LEFT JOIN manual_expenses me ON me.cost_entry_id = pce.id
       LEFT JOIN suppliers s ON s.id = me.supplier_id
       WHERE pce.project_id = ? AND pce.status = 'RECOGNIZED'
       ORDER BY pce.cost_date DESC, pce.id DESC`, [projectId.data]
    );
    return res.json({ ok: true, expenses: rows.map((row) => ({ ...row, amount: roundMoney(row.amount) })) });
  } catch (error) { return next(error); }
});

router.post("/manual-expenses/:id/payments", requirePermission("finance.payables.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = z.object({ paymentDate: dateSchema, amount: positive(), paymentMethod: z.string().trim().min(2).max(40), bankReference: optionalText(120) }).strict().safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de pago de gasto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [expenseRows] = await connection.execute(
      `SELECT me.id, me.payment_status AS paymentStatus, me.cost_entry_id AS costEntryId,
              pce.amount AS expenseAmount, pce.project_id AS projectId
       FROM manual_expenses me INNER JOIN project_cost_entries pce ON pce.id = me.cost_entry_id
       WHERE me.id = ? LIMIT 1 FOR UPDATE`, [id.data]
    );
    const expense = expenseRows[0];
    if (!expense) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Gasto manual no encontrado." }); }
    if (expense.paymentStatus === "NOT_APPLICABLE") { await connection.rollback(); return res.status(409).json({ ok: false, message: "El pago de este gasto se controla mediante una factura de proveedor." }); }
    const [sumRows] = await connection.execute("SELECT COALESCE(SUM(amount),0) AS paid FROM manual_expense_payments WHERE manual_expense_id = ?", [id.data]);
    const outstanding = calculateOutstanding(expense.expenseAmount, sumRows[0].paid);
    if (parsed.data.amount > outstanding + 0.001) { await connection.rollback(); return res.status(409).json({ ok: false, message: "El pago excede el saldo del gasto.", outstanding, requested: parsed.data.amount }); }
    const [result] = await connection.execute(
      `INSERT INTO manual_expense_payments (manual_expense_id, payment_date, amount, payment_method, bank_reference, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id.data, parsed.data.paymentDate, parsed.data.amount, parsed.data.paymentMethod, parsed.data.bankReference ?? null, req.auth.userId]
    );
    const paid = toNumber(sumRows[0].paid) + parsed.data.amount;
    const status = paid + 0.001 >= toNumber(expense.expenseAmount) ? "PAID" : "PARTIALLY_PAID";
    await connection.execute("UPDATE manual_expenses SET payment_status = ?, paid_at = ? WHERE id = ?", [status, status === "PAID" ? `${parsed.data.paymentDate} 23:59:59` : null, id.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "manual_expense_payments", entityId: result.insertId, action: "PAYMENT_CREATE", newValues: { manualExpenseId: id.data, ...parsed.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Pago de gasto manual registrado.", paymentId: result.insertId, paymentStatus: status, totalPaid: roundMoney(paid), outstanding: roundMoney(toNumber(expense.expenseAmount) - paid) });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); return next(error); }
  finally { connection?.release(); }
});

// ---------------- Supplier invoices / accounts payable ----------------
router.get("/payables/invoices", requirePermission("finance.payables.read"), async (req, res, next) => {
  const { page, pageSize, offset } = pagination(req.query);
  const status = req.query.status ? String(req.query.status).toUpperCase() : "ALL";
  if (!["ALL", "REGISTERED", "PARTIALLY_PAID", "PAID", "DISPUTED", "CANCELLED"].includes(status)) return res.status(400).json({ ok: false, message: "Estado de factura inválido." });
  const dueBefore = req.query.dueBefore ? dateSchema.safeParse(req.query.dueBefore) : null;
  const dueAfter = req.query.dueAfter ? dateSchema.safeParse(req.query.dueAfter) : null;
  const supplierId = req.query.supplierId ? idSchema.safeParse(req.query.supplierId) : null;
  const projectId = req.query.projectId ? idSchema.safeParse(req.query.projectId) : null;
  if ((dueBefore && !dueBefore.success) || (dueAfter && !dueAfter.success) || (supplierId && !supplierId.success) || (projectId && !projectId.success)) return res.status(400).json({ ok: false, message: "Filtros de factura inválidos." });
  const conditions = ["(? = 'ALL' OR si.status = ?)", "(? IS NULL OR si.due_date <= ?)", "(? IS NULL OR si.due_date >= ?)", "(? IS NULL OR si.supplier_id = ?)", "(? IS NULL OR EXISTS (SELECT 1 FROM supplier_invoice_lines sil INNER JOIN project_cost_entries pce ON pce.id = sil.cost_entry_id WHERE sil.supplier_invoice_id = si.id AND pce.project_id = ?))"];
  const params = [status, status, dueBefore?.data ?? null, dueBefore?.data ?? null, dueAfter?.data ?? null, dueAfter?.data ?? null, supplierId?.data ?? null, supplierId?.data ?? null, projectId?.data ?? null, projectId?.data ?? null];
  try {
    const [countRows] = await pool.execute(`SELECT COUNT(*) AS total FROM supplier_invoices si WHERE ${conditions.join(" AND ")}`, params);
    const [rows] = await pool.execute(
      `SELECT si.id, si.supplier_id AS supplierId, s.business_name AS supplierName, si.invoice_number AS invoiceNumber,
              si.issue_date AS issueDate, si.due_date AS dueDate, si.currency, si.subtotal, si.tax_amount AS taxAmount,
              si.total_amount AS totalAmount, si.status,
              COALESCE(SUM(sip.amount),0) AS paidAmount,
              GREATEST(si.total_amount - COALESCE(SUM(sip.amount),0),0) AS outstanding,
              CASE WHEN si.due_date < CURDATE() AND si.status NOT IN ('PAID','CANCELLED') THEN TRUE ELSE FALSE END AS isOverdue,
              DATEDIFF(si.due_date, CURDATE()) AS daysUntilDue,
              CASE WHEN si.due_date IS NULL THEN 'NO_DUE_DATE'
                   WHEN si.due_date < CURDATE() AND si.status NOT IN ('PAID','CANCELLED') THEN 'OVERDUE'
                   WHEN si.due_date = CURDATE() THEN 'DUE_TODAY'
                   WHEN si.due_date <= DATE_ADD(CURDATE(), INTERVAL 7 DAY) THEN 'DUE_SOON'
                   ELSE 'UPCOMING' END AS paymentPriority
       FROM supplier_invoices si INNER JOIN suppliers s ON s.id = si.supplier_id
       LEFT JOIN supplier_invoice_payments sip ON sip.supplier_invoice_id = si.id
       WHERE ${conditions.join(" AND ")}
       GROUP BY si.id ORDER BY (si.due_date IS NULL), si.due_date, si.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    return res.json({ ok: true, invoices: rows, pagination: { page, pageSize, total: Number(countRows[0].total), totalPages: Math.ceil(Number(countRows[0].total) / pageSize) } });
  } catch (error) { return next(error); }
});
router.post("/payables/invoices", requirePermission("finance.payables.manage"), async (req, res, next) => {
  const parsed = supplierInvoiceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de factura de proveedor inválidos.", errors: parsed.error.flatten() });
  const value = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [suppliers] = await connection.execute("SELECT id FROM suppliers WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE", [value.supplierId]);
    if (!suppliers.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proveedor inexistente o inactivo." }); }
    const checkedCostEntryIds = new Set();
    for (const line of value.lines) {
      if (!line.costEntryId || checkedCostEntryIds.has(Number(line.costEntryId))) continue;
      checkedCostEntryIds.add(Number(line.costEntryId));
      const [costs] = await connection.execute("SELECT id, amount, status FROM project_cost_entries WHERE id = ? LIMIT 1 FOR UPDATE", [line.costEntryId]);
      if (!costs.length || costs[0].status !== "RECOGNIZED") { await connection.rollback(); return res.status(400).json({ ok: false, message: `La partida de costo ${line.costEntryId} no existe o no está reconocida.` }); }
      const [alreadyLinked] = await connection.execute(
        `SELECT COALESCE(SUM(sil.line_amount),0) AS linkedAmount
         FROM supplier_invoice_lines sil INNER JOIN supplier_invoices si ON si.id = sil.supplier_invoice_id
         WHERE sil.cost_entry_id = ? AND si.status <> 'CANCELLED'`, [line.costEntryId]
      );
      const sameRequestAmount = value.lines.filter((item) => Number(item.costEntryId) === Number(line.costEntryId)).reduce((sum, item) => sum + Number(item.lineAmount), 0);
      if (toNumber(alreadyLinked[0].linkedAmount) + sameRequestAmount - toNumber(costs[0].amount) > 0.01) {
        await connection.rollback(); return res.status(409).json({ ok: false, message: `Los importes de facturas vinculados al costo ${line.costEntryId} superarían el costo reconocido.` });
      }
      const [manual] = await connection.execute("SELECT id FROM manual_expenses WHERE cost_entry_id = ? LIMIT 1 FOR UPDATE", [line.costEntryId]);
      if (manual.length) {
        const [alreadyPaid] = await connection.execute("SELECT COUNT(*) AS total FROM manual_expense_payments WHERE manual_expense_id = ?", [manual[0].id]);
        if (Number(alreadyPaid[0].total) > 0) { await connection.rollback(); return res.status(409).json({ ok: false, message: `El costo ${line.costEntryId} ya tiene pagos manuales; no lo vincules además a una factura por pagar.` }); }
      }
    }
    const [result] = await connection.execute(
      `INSERT INTO supplier_invoices (supplier_id, invoice_number, issue_date, due_date, currency, subtotal, tax_amount, total_amount, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'REGISTERED', ?)`,
      [value.supplierId, value.invoiceNumber, value.issueDate, value.dueDate ?? null, value.currency, value.subtotal, value.taxAmount, value.totalAmount, value.notes ?? null]
    );
    for (const line of value.lines) {
      await connection.execute(
        `INSERT INTO supplier_invoice_lines (supplier_invoice_id, cost_entry_id, description, quantity, unit_price, line_amount)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [result.insertId, line.costEntryId ?? null, line.description, line.quantity ?? null, line.unitPrice ?? null, line.lineAmount]
      );
      if (line.costEntryId) {
        await connection.execute("UPDATE manual_expenses SET payment_status = 'NOT_APPLICABLE' WHERE cost_entry_id = ? AND payment_status <> 'NOT_APPLICABLE'", [line.costEntryId]);
      }
    }
    await writeAudit(connection, { userId: req.auth.userId, entityName: "supplier_invoices", entityId: result.insertId, action: "CREATE", newValues: { supplierId: value.supplierId, invoiceNumber: value.invoiceNumber, totalAmount: value.totalAmount, lineCount: value.lines.length }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Factura de proveedor registrada; no se generó un costo duplicado.", supplierInvoiceId: result.insertId, status: "REGISTERED", totalAmount: value.totalAmount });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); if (isDuplicate(error)) return res.status(409).json({ ok: false, message: "Ya existe una factura con ese número para el proveedor." }); return next(error); }
  finally { connection?.release(); }
});
router.get("/payables/invoices/:id", requirePermission("finance.payables.read"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ ok: false, message: "Factura inválida." });
  try {
    const balance = await getInvoiceBalance(pool, id.data);
    if (!balance) return res.status(404).json({ ok: false, message: "Factura no encontrada." });
    const [lines] = await pool.execute(
      `SELECT sil.id, sil.cost_entry_id AS costEntryId, sil.description, sil.quantity, sil.unit_price AS unitPrice, sil.line_amount AS lineAmount,
              pce.project_id AS projectId, p.project_code AS projectCode
       FROM supplier_invoice_lines sil LEFT JOIN project_cost_entries pce ON pce.id = sil.cost_entry_id
       LEFT JOIN projects p ON p.id = pce.project_id WHERE sil.supplier_invoice_id = ? ORDER BY sil.id`, [id.data]
    );
    const [payments] = await pool.execute("SELECT id, payment_date AS paymentDate, amount, payment_method AS paymentMethod, bank_reference AS bankReference FROM supplier_invoice_payments WHERE supplier_invoice_id = ? ORDER BY payment_date, id", [id.data]);
    return res.json({ ok: true, invoice: balance, lines, payments });
  } catch (error) { return next(error); }
});
router.post("/payables/invoices/:id/payments", requirePermission("finance.payables.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = invoicePaymentSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de pago inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [invoiceRows] = await connection.execute("SELECT id, total_amount AS totalAmount, status FROM supplier_invoices WHERE id = ? LIMIT 1 FOR UPDATE", [id.data]);
    const invoice = invoiceRows[0];
    if (!invoice) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Factura no encontrada." }); }
    if (["CANCELLED", "DISPUTED"].includes(invoice.status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No se puede pagar una factura cancelada o en disputa." }); }
    const [sumRows] = await connection.execute("SELECT COALESCE(SUM(amount),0) AS paid FROM supplier_invoice_payments WHERE supplier_invoice_id = ?", [id.data]);
    const outstanding = calculateOutstanding(invoice.totalAmount, sumRows[0].paid);
    if (parsed.data.amount > outstanding + 0.001) { await connection.rollback(); return res.status(409).json({ ok: false, message: "El pago excede el saldo pendiente de la factura.", outstanding, requested: parsed.data.amount }); }
    const [result] = await connection.execute(
      `INSERT INTO supplier_invoice_payments (supplier_invoice_id, payment_date, amount, payment_method, bank_reference, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id.data, parsed.data.paymentDate, parsed.data.amount, parsed.data.paymentMethod, parsed.data.bankReference ?? null, req.auth.userId]
    );
    const paid = toNumber(sumRows[0].paid) + parsed.data.amount;
    const status = paid + 0.001 >= toNumber(invoice.totalAmount) ? "PAID" : "PARTIALLY_PAID";
    await connection.execute("UPDATE supplier_invoices SET status = ? WHERE id = ?", [status, id.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "supplier_invoice_payments", entityId: result.insertId, action: "PAYMENT_CREATE", newValues: { supplierInvoiceId: id.data, ...parsed.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Pago a proveedor registrado.", paymentId: result.insertId, invoiceStatus: status, totalPaid: roundMoney(paid), outstanding: roundMoney(toNumber(invoice.totalAmount) - paid) });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); return next(error); }
  finally { connection?.release(); }
});

// ---------------- Customer receivables / collections ----------------
router.get("/receivables", requirePermission("finance.receivables.read"), async (req, res, next) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : "ALL";
  if (!["ALL", "OPEN", "PARTIALLY_PAID", "PAID", "CANCELLED"].includes(status)) return res.status(400).json({ ok: false, message: "Estado de cuenta por cobrar inválido." });
  const projectId = req.query.projectId ? idSchema.safeParse(req.query.projectId) : null;
  const customerId = req.query.customerId ? idSchema.safeParse(req.query.customerId) : null;
  if ((projectId && !projectId.success) || (customerId && !customerId.success)) return res.status(400).json({ ok: false, message: "Filtro de cliente o proyecto inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT cr.id, cr.customer_id AS customerId, c.business_name AS customerName,
              cr.project_id AS projectId, p.project_code AS projectCode, cr.description,
              cr.issue_date AS issueDate, cr.due_date AS dueDate, cr.amount, cr.status,
              COALESCE(a.applied,0) AS applied,
              GREATEST(cr.amount - COALESCE(a.applied,0),0) AS outstanding,
              CASE WHEN cr.due_date < CURDATE() AND cr.status NOT IN ('PAID','CANCELLED') THEN TRUE ELSE FALSE END AS isOverdue,
              DATEDIFF(cr.due_date, CURDATE()) AS daysUntilDue,
              CASE WHEN cr.due_date IS NULL THEN 'NO_DUE_DATE'
                   WHEN cr.due_date < CURDATE() AND cr.status NOT IN ('PAID','CANCELLED') THEN 'OVERDUE'
                   WHEN cr.due_date = CURDATE() THEN 'DUE_TODAY'
                   WHEN cr.due_date <= DATE_ADD(CURDATE(), INTERVAL 7 DAY) THEN 'DUE_SOON'
                   ELSE 'UPCOMING' END AS collectionPriority
       FROM customer_receivables cr INNER JOIN customers c ON c.id = cr.customer_id
       INNER JOIN projects p ON p.id = cr.project_id
       LEFT JOIN (SELECT receivable_id, SUM(amount_applied) AS applied FROM customer_payment_allocations GROUP BY receivable_id) a ON a.receivable_id = cr.id
       WHERE (? = 'ALL' OR cr.status = ?) AND (? IS NULL OR cr.project_id = ?) AND (? IS NULL OR cr.customer_id = ?)
       ORDER BY (cr.due_date IS NULL), cr.due_date, cr.id DESC`,
      [status, status, projectId?.data ?? null, projectId?.data ?? null, customerId?.data ?? null, customerId?.data ?? null]
    );
    return res.json({ ok: true, receivables: rows });
  } catch (error) { return next(error); }
});
router.post("/receivables", requirePermission("finance.receivables.manage"), async (req, res, next) => {
  const parsed = receivableSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de cuenta por cobrar inválidos.", errors: parsed.error.flatten() });
  const value = parsed.data;
  try {
    const [projects] = await pool.execute("SELECT id, customer_id FROM projects WHERE id = ? LIMIT 1", [value.projectId]);
    if (!projects.length) return res.status(404).json({ ok: false, message: "Proyecto no encontrado." });
    if (Number(projects[0].customer_id) !== Number(value.customerId)) return res.status(400).json({ ok: false, message: "El cliente indicado no corresponde al proyecto." });
    const [result] = await pool.execute(
      `INSERT INTO customer_receivables (customer_id, project_id, description, issue_date, due_date, amount, status)
       VALUES (?, ?, ?, ?, ?, ?, 'OPEN')`,
      [value.customerId, value.projectId, value.description, value.issueDate, value.dueDate ?? null, value.amount]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "customer_receivables", entityId: result.insertId, action: "CREATE", newValues: value, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Cuenta por cobrar registrada.", receivableId: result.insertId, status: "OPEN", outstanding: value.amount });
  } catch (error) { return next(error); }
});
router.post("/customer-payments", requirePermission("finance.collections.manage"), async (req, res, next) => {
  const parsed = customerPaymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de cobro inválidos.", errors: parsed.error.flatten() });
  const value = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [customers] = await connection.execute("SELECT id FROM customers WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE", [value.customerId]);
    if (!customers.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Cliente inexistente o inactivo." }); }
    if (value.projectId) {
      const [projects] = await connection.execute("SELECT id, customer_id FROM projects WHERE id = ? LIMIT 1", [value.projectId]);
      if (!projects.length || Number(projects[0].customer_id) !== Number(value.customerId)) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El proyecto no corresponde al cliente." }); }
    }
    const [result] = await connection.execute(
      `INSERT INTO customer_payments (customer_id, project_id, payment_date, amount, payment_method, bank_reference, bank_account_label, notes, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [value.customerId, value.projectId ?? null, value.paymentDate, value.amount, value.paymentMethod, value.bankReference ?? null, value.bankAccountLabel ?? null, value.notes ?? null, req.auth.userId]
    );
    const payment = { id: result.insertId, customerId: value.customerId, projectId: value.projectId ?? null };
    const applied = [];
    for (const allocation of value.allocations) applied.push(await applyPaymentAllocation(connection, payment, allocation.receivableId, allocation.amountApplied));
    await writeAudit(connection, { userId: req.auth.userId, entityName: "customer_payments", entityId: result.insertId, action: "CREATE", newValues: { ...value, allocations: applied }, ipAddress: req.ip });
    await connection.commit();
    const allocatedAmount = roundMoney(value.allocations.reduce((sum, item) => sum + item.amountApplied, 0));
    return res.status(201).json({ ok: true, message: "Cobro del cliente registrado.", customerPaymentId: result.insertId, amount: value.amount, allocatedAmount, unappliedAmount: roundMoney(value.amount - allocatedAmount) });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); if (error.status) return res.status(error.status).json({ ok: false, message: error.message, ...(error.details || {}) }); return next(error); }
  finally { connection?.release(); }
});
router.post("/customer-payments/:id/allocations", requirePermission("finance.collections.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = allocationSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de aplicación de cobro inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT cp.id, cp.customer_id AS customerId, cp.project_id AS projectId, cp.amount
       FROM customer_payments cp WHERE cp.id = ? LIMIT 1 FOR UPDATE`, [id.data]
    );
    const payment = rows[0];
    if (!payment) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Cobro no encontrado." }); }
    const [allocatedRows] = await connection.execute("SELECT COALESCE(SUM(amount_applied),0) AS allocated FROM customer_payment_allocations WHERE customer_payment_id = ?", [id.data]);
    const unapplied = calculateOutstanding(payment.amount, allocatedRows[0].allocated);
    if (parsed.data.amountApplied > unapplied + 0.001) { await connection.rollback(); return res.status(409).json({ ok: false, message: "La aplicación excede el saldo no aplicado del cobro.", unapplied, requested: parsed.data.amountApplied }); }
    const allocation = await applyPaymentAllocation(connection, payment, parsed.data.receivableId, parsed.data.amountApplied);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "customer_payment_allocations", entityId: allocation.allocationId, action: "APPLY_PAYMENT", newValues: { paymentId: id.data, ...allocation }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Cobro aplicado a la cuenta por cobrar.", allocation, unappliedAmount: roundMoney(unapplied - parsed.data.amountApplied) });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); if (error.status) return res.status(error.status).json({ ok: false, message: error.message, ...(error.details || {}) }); return next(error); }
  finally { connection?.release(); }
});
router.get("/customer-payments", requirePermission("finance.collections.read"), async (req, res, next) => {
  const customerId = req.query.customerId ? idSchema.safeParse(req.query.customerId) : null;
  const projectId = req.query.projectId ? idSchema.safeParse(req.query.projectId) : null;
  if ((customerId && !customerId.success) || (projectId && !projectId.success)) return res.status(400).json({ ok: false, message: "Filtro inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT cp.id, cp.customer_id AS customerId, c.business_name AS customerName,
              cp.project_id AS projectId, cp.payment_date AS paymentDate, cp.amount,
              cp.payment_method AS paymentMethod, cp.bank_reference AS bankReference,
              cp.bank_account_label AS bankAccountLabel, COALESCE(a.allocated,0) AS allocatedAmount,
              GREATEST(cp.amount - COALESCE(a.allocated,0),0) AS unappliedAmount
       FROM customer_payments cp INNER JOIN customers c ON c.id = cp.customer_id
       LEFT JOIN (SELECT customer_payment_id, SUM(amount_applied) AS allocated FROM customer_payment_allocations GROUP BY customer_payment_id) a
         ON a.customer_payment_id = cp.id
       WHERE (? IS NULL OR cp.customer_id = ?) AND (? IS NULL OR cp.project_id = ?)
       ORDER BY cp.payment_date DESC, cp.id DESC LIMIT 500`,
      [customerId?.data ?? null, customerId?.data ?? null, projectId?.data ?? null, projectId?.data ?? null]
    );
    return res.json({ ok: true, payments: rows });
  } catch (error) { return next(error); }
});

// ---------------- Customer invoice request tracking (not CFDI issuance) ----------------
router.get("/customer-invoices", requirePermission("finance.customer_invoices.read"), async (req, res, next) => {
  const status = req.query.status ? String(req.query.status).toUpperCase() : "ALL";
  const projectId = req.query.projectId ? idSchema.safeParse(req.query.projectId) : null;
  if (!["ALL", "REQUESTED", "PREPARING", "ISSUED", "CANCELLED"].includes(status) || (projectId && !projectId.success)) return res.status(400).json({ ok: false, message: "Filtros de facturación inválidos." });
  try {
    const [rows] = await pool.execute(
      `SELECT ci.id, ci.customer_id AS customerId, c.business_name AS customerName,
              ci.project_id AS projectId, p.project_code AS projectCode, ci.receivable_id AS receivableId,
              ci.billing_status AS billingStatus, ci.request_date AS requestDate, ci.issue_date AS issueDate,
              ci.cfdi_uuid AS cfdiUuid, ci.subtotal, ci.tax_amount AS taxAmount, ci.total_amount AS totalAmount, ci.notes
       FROM customer_invoices ci INNER JOIN customers c ON c.id = ci.customer_id
       INNER JOIN projects p ON p.id = ci.project_id
       WHERE (? = 'ALL' OR ci.billing_status = ?) AND (? IS NULL OR ci.project_id = ?)
       ORDER BY ci.request_date DESC, ci.id DESC`,
      [status, status, projectId?.data ?? null, projectId?.data ?? null]
    );
    return res.json({ ok: true, customerInvoices: rows });
  } catch (error) { return next(error); }
});

router.post("/customer-invoices", requirePermission("finance.customer_invoices.manage"), async (req, res, next) => {
  const parsed = customerInvoiceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de solicitud de factura inválidos.", errors: parsed.error.flatten() });
  const value = parsed.data;
  try {
    const [projects] = await pool.execute("SELECT customer_id FROM projects WHERE id = ? LIMIT 1", [value.projectId]);
    if (!projects.length || Number(projects[0].customer_id) !== Number(value.customerId)) return res.status(400).json({ ok: false, message: "El proyecto no corresponde al cliente." });
    if (value.receivableId) {
      const [receivables] = await pool.execute("SELECT customer_id, project_id FROM customer_receivables WHERE id = ? LIMIT 1", [value.receivableId]);
      if (!receivables.length || Number(receivables[0].customer_id) !== Number(value.customerId) || Number(receivables[0].project_id) !== Number(value.projectId)) return res.status(400).json({ ok: false, message: "La cuenta por cobrar no corresponde al cliente y proyecto." });
    }
    const [result] = await pool.execute(
      `INSERT INTO customer_invoices (customer_id, project_id, receivable_id, billing_status, request_date, notes)
       VALUES (?, ?, ?, 'REQUESTED', ?, ?)`,
      [value.customerId, value.projectId, value.receivableId ?? null, value.requestDate, value.notes ?? null]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "customer_invoices", entityId: result.insertId, action: "BILLING_REQUEST_CREATE", newValues: value, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Solicitud de facturación registrada. El CFDI debe emitirse mediante el proceso fiscal autorizado.", customerInvoiceId: result.insertId, billingStatus: "REQUESTED" });
  } catch (error) { return next(error); }
});
router.patch("/customer-invoices/:id/status", requirePermission("finance.customer_invoices.manage"), async (req, res, next) => {
  const id = idSchema.safeParse(req.params.id);
  const parsed = customerInvoiceStatusSchema.safeParse(req.body);
  if (!id.success || !parsed.success) return res.status(400).json({ ok: false, message: "Actualización de facturación inválida.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const value = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection(); await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT * FROM customer_invoices WHERE id = ? LIMIT 1 FOR UPDATE", [id.data]);
    const invoice = rows[0];
    if (!invoice) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Solicitud de factura no encontrada." }); }
    const transitions = { REQUESTED: ["PREPARING", "CANCELLED"], PREPARING: ["ISSUED", "CANCELLED"], ISSUED: [], CANCELLED: [] };
    if (!(transitions[invoice.billing_status] || []).includes(value.billingStatus)) { await connection.rollback(); return res.status(409).json({ ok: false, message: `Transición no permitida: ${invoice.billing_status} -> ${value.billingStatus}.` }); }
    if (value.billingStatus === "ISSUED") {
      if (!value.issueDate || !value.cfdiUuid || value.subtotal === undefined || value.taxAmount === undefined || value.totalAmount === undefined) {
        await connection.rollback(); return res.status(400).json({ ok: false, message: "Para marcar ISSUED se requiere issueDate, cfdiUuid, subtotal, taxAmount y totalAmount." });
      }
      if (Math.abs(roundMoney(value.subtotal + value.taxAmount) - value.totalAmount) > 0.01) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El total debe ser igual a subtotal más impuestos." }); }
      await connection.execute(
        `UPDATE customer_invoices SET billing_status = 'ISSUED', issue_date = ?, cfdi_uuid = ?, subtotal = ?, tax_amount = ?, total_amount = ?, notes = COALESCE(?, notes) WHERE id = ?`,
        [value.issueDate, value.cfdiUuid, value.subtotal, value.taxAmount, value.totalAmount, value.notes ?? null, id.data]
      );
    } else {
      await connection.execute("UPDATE customer_invoices SET billing_status = ?, notes = COALESCE(?, notes) WHERE id = ?", [value.billingStatus, value.notes ?? null, id.data]);
    }
    await writeAudit(connection, { userId: req.auth.userId, entityName: "customer_invoices", entityId: id.data, action: "BILLING_STATUS_CHANGE", oldValues: { billingStatus: invoice.billing_status }, newValues: value, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Estado de solicitud de facturación actualizado.", customerInvoiceId: id.data, billingStatus: value.billingStatus, note: value.billingStatus === "ISSUED" ? "Se registraron metadatos del CFDI; el sistema no emitió el comprobante." : undefined });
  } catch (error) { if (connection) await connection.rollback().catch(() => {}); if (isDuplicate(error)) return res.status(409).json({ ok: false, message: "El UUID del CFDI ya está registrado." }); return next(error); }
  finally { connection?.release(); }
});

// ---------------- Cash flow ----------------
router.get("/cash-flow", requirePermission("finance.cashflow.read"), async (req, res, next) => {
  const from = req.query.fromDate ? dateSchema.safeParse(req.query.fromDate) : null;
  const to = req.query.toDate ? dateSchema.safeParse(req.query.toDate) : null;
  if ((from && !from.success) || (to && !to.success)) return res.status(400).json({ ok: false, message: "Rango de fechas inválido." });
  const fromDate = from?.data ?? "1000-01-01";
  const toDate = to?.data ?? "9999-12-31";
  try {
    const [rows] = await pool.execute(
      `SELECT movementDate, direction, source, reference, description, amount, projectId FROM (
         SELECT cp.payment_date AS movementDate, 'IN' AS direction, 'CUSTOMER_PAYMENT' AS source,
                COALESCE(cp.bank_reference, CONCAT('COBRO-', cp.id)) AS reference,
                CONCAT('Cobro de ', c.business_name) AS description, cp.amount, cp.project_id AS projectId
         FROM customer_payments cp INNER JOIN customers c ON c.id = cp.customer_id
         UNION ALL
         SELECT sip.payment_date, 'OUT', 'SUPPLIER_INVOICE_PAYMENT', COALESCE(sip.bank_reference, si.invoice_number),
                CONCAT('Pago a proveedor ', s.business_name), sip.amount, NULL
         FROM supplier_invoice_payments sip INNER JOIN supplier_invoices si ON si.id = sip.supplier_invoice_id INNER JOIN suppliers s ON s.id = si.supplier_id
         UNION ALL
         SELECT mep.payment_date, 'OUT', 'MANUAL_EXPENSE_PAYMENT', COALESCE(mep.bank_reference, CONCAT('GASTO-', mep.id)),
                pce.description, mep.amount, pce.project_id
         FROM manual_expense_payments mep INNER JOIN manual_expenses me ON me.id = mep.manual_expense_id INNER JOIN project_cost_entries pce ON pce.id = me.cost_entry_id
         UNION ALL
         SELECT DATE(pd.paid_at), 'OUT', 'PAYROLL_PAYMENT', COALESCE(pd.payment_reference, CONCAT('NOMINA-', pd.id)),
                CONCAT('Pago de nómina empleado ', pd.employee_id), pd.net_amount, NULL
         FROM payroll_details pd WHERE pd.status = 'PAID' AND pd.paid_at IS NOT NULL
       ) movements WHERE movementDate BETWEEN ? AND ? ORDER BY movementDate DESC, source`,
      [fromDate, toDate]
    );
    const entries = rows.map((row) => ({ ...row, amount: roundMoney(row.amount) }));
    const cashIn = roundMoney(entries.filter((row) => row.direction === "IN").reduce((sum, row) => sum + row.amount, 0));
    const cashOut = roundMoney(entries.filter((row) => row.direction === "OUT").reduce((sum, row) => sum + row.amount, 0));
    return res.json({ ok: true, period: { fromDate: from?.data ?? null, toDate: to?.data ?? null }, totals: { cashIn, cashOut, netCashFlow: roundMoney(cashIn - cashOut) }, movements: entries });
  } catch (error) { return next(error); }
});

export default router;
