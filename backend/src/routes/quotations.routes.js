import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { calculateQuotation } from "../utils/quotation-calculations.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Fecha inválida.");
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const itemSchema = z.object({
  serviceId: z.coerce.number().int().positive().safe().nullable().optional(),
  description: z.string().trim().min(2).max(255).optional(),
  quantity: z.coerce.number().finite().positive().max(999999999.999),
  unit: z.string().trim().min(1).max(30).optional(),
  unitPrice: z.coerce.number().finite().min(0).max(999999999999.99).optional(),
  lineDiscount: z.coerce.number().finite().min(0).max(999999999999.99).default(0),
  sortOrder: z.coerce.number().int().min(0).max(10000).optional()
}).strict();
const quotationInputSchema = z.object({
  customerId: z.coerce.number().int().positive().safe(),
  prospectId: z.coerce.number().int().positive().safe().nullable().optional(),
  issueDate: dateSchema.optional(),
  validUntil: dateSchema.nullable().optional(),
  discountAmount: z.coerce.number().finite().min(0).max(999999999999.99).default(0),
  taxRate: z.coerce.number().finite().min(0).max(100).default(0),
  requiresInvoice: z.boolean().default(false),
  terms: optionalText(12000),
  items: z.array(itemSchema).min(1).max(100)
}).strict().superRefine((value, context) => {
  const issueDate = value.issueDate || todayMexico();
  if (value.validUntil && value.validUntil < issueDate) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["validUntil"], message: "La vigencia no puede ser anterior a la fecha de emisión." });
  }
  value.items.forEach((item, index) => {
    if (!item.serviceId && (!item.description || !item.unit || item.unitPrice === undefined)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["items", index], message: "Los conceptos personalizados requieren descripción, unidad y precio unitario." });
    }
  });
});
const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  status: z.enum(["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED", "CONVERTED", "ALL"]).default("ALL"),
  customerId: z.coerce.number().int().positive().safe().optional()
});
const statusSchema = z.object({ status: z.enum(["SENT", "ACCEPTED", "REJECTED", "EXPIRED"]) }).strict();

function todayMexico() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
}
function isDuplicateKey(error) { return error?.code === "ER_DUP_ENTRY"; }

async function validateCustomerAndProspect(executor, customerId, prospectId) {
  const [customers] = await executor.execute(
    "SELECT id, business_name FROM customers WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE", [customerId]
  );
  if (!customers.length) return { error: "El cliente no existe o está inactivo." };
  if (prospectId) {
    const [prospects] = await executor.execute(
      "SELECT id, customer_id, stage FROM prospects WHERE id = ? LIMIT 1 FOR UPDATE", [prospectId]
    );
    if (!prospects.length) return { error: "El prospecto relacionado no existe." };
    if (prospects[0].customer_id && Number(prospects[0].customer_id) !== Number(customerId)) {
      return { error: "El prospecto ya está relacionado con otro cliente." };
    }
    if (prospects[0].stage === "LOST") return { error: "No se puede cotizar sobre un prospecto marcado como perdido." };
  }
  return { customer: customers[0] };
}

async function prepareQuotationItems(executor, rawItems, issueDate) {
  const items = [];
  for (let index = 0; index < rawItems.length; index += 1) {
    const raw = rawItems[index];
    let service = null;
    if (raw.serviceId) {
      const [serviceRows] = await executor.execute(
        "SELECT id, code, name, default_unit FROM service_catalog WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE",
        [raw.serviceId]
      );
      service = serviceRows[0] || null;
      if (!service) throw Object.assign(new Error(`El servicio del concepto ${index + 1} no existe o está inactivo.`), { status: 400 });
    }

    let unitPrice = raw.unitPrice;
    let unit = raw.unit || service?.default_unit;
    if (unitPrice === undefined && service) {
      const [rateRows] = await executor.execute(
        `SELECT unit, unit_price FROM service_rates
         WHERE service_id = ? AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)
         ORDER BY valid_from DESC, id DESC LIMIT 1`,
        [service.id, issueDate, issueDate]
      );
      if (!rateRows.length) {
        throw Object.assign(new Error(`El servicio "${service.name}" no tiene una tarifa vigente para ${issueDate}. Captura unitPrice en la cotización o registra una tarifa.`), { status: 400 });
      }
      unitPrice = Number(rateRows[0].unit_price);
      unit = raw.unit || rateRows[0].unit;
    }
    const description = raw.description || service?.name;
    if (!description || !unit || unitPrice === undefined) {
      throw Object.assign(new Error(`El concepto ${index + 1} requiere descripción, unidad y precio unitario.`), { status: 400 });
    }
    items.push({
      serviceId: service?.id ?? null,
      description,
      quantity: raw.quantity,
      unit,
      unitPrice,
      lineDiscount: raw.lineDiscount ?? 0,
      sortOrder: raw.sortOrder ?? index
    });
  }
  return items;
}

async function insertQuotationItems(executor, quotationId, items) {
  for (const item of items) {
    await executor.execute(
      `INSERT INTO quotation_items
        (quotation_id, service_id, description, quantity, unit, unit_price, line_discount, line_total, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [quotationId, item.serviceId, item.description, item.quantity, item.unit,
        item.unitPrice, item.lineDiscount, item.lineTotal, item.sortOrder]
    );
  }
}

async function getQuotationDetail(executor, quotationId) {
  const [rows] = await executor.execute(
    `SELECT q.id, q.quotation_number AS quotationNumber, q.customer_id AS customerId,
            c.business_name AS customerName, c.tax_id AS customerTaxId,
            q.prospect_id AS prospectId, q.issue_date AS issueDate,
            q.valid_until AS validUntil, q.status, q.subtotal,
            q.discount_amount AS discountAmount, q.tax_rate AS taxRate,
            q.requires_invoice AS requiresInvoice, q.tax_amount AS taxAmount, q.total_amount AS totalAmount,
            q.terms, q.prepared_by AS preparedBy, u.full_name AS preparedByName,
            q.created_at AS createdAt, q.updated_at AS updatedAt
     FROM quotations q
     INNER JOIN customers c ON c.id = q.customer_id
     INNER JOIN users u ON u.id = q.prepared_by
     WHERE q.id = ? LIMIT 1`, [quotationId]
  );
  if (!rows.length) return null;
  const [items] = await executor.execute(
    `SELECT qi.id, qi.service_id AS serviceId, sc.code AS serviceCode,
            qi.description, qi.quantity, qi.unit, qi.unit_price AS unitPrice,
            qi.line_discount AS lineDiscount, qi.line_total AS lineTotal,
            qi.sort_order AS sortOrder
     FROM quotation_items qi
     LEFT JOIN service_catalog sc ON sc.id = qi.service_id
     WHERE qi.quotation_id = ? ORDER BY qi.sort_order, qi.id`, [quotationId]
  );
  return { ...rows[0], items };
}

router.get("/", requirePermission("quotations.read"), async (req, res, next) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Parámetros de búsqueda inválidos.", errors: parsed.error.flatten() });
  const { page, pageSize, q, status, customerId } = parsed.data;
  const conditions = [];
  const params = [];
  if (status !== "ALL") { conditions.push("q.status = ?"); params.push(status); }
  if (customerId) { conditions.push("q.customer_id = ?"); params.push(customerId); }
  if (q) {
    conditions.push("(q.quotation_number LIKE ? OR c.business_name LIKE ?)");
    const term = `%${q}%`;
    params.push(term, term);
  }
  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const offset = (page - 1) * pageSize;
  try {
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM quotations q INNER JOIN customers c ON c.id = q.customer_id ${whereSql}`, params
    );
    const [quotations] = await pool.execute(
      `SELECT q.id, q.quotation_number AS quotationNumber, q.customer_id AS customerId,
              c.business_name AS customerName, q.issue_date AS issueDate,
              q.valid_until AS validUntil, q.status, q.subtotal,
              q.discount_amount AS discountAmount, q.tax_rate AS taxRate,
              q.requires_invoice AS requiresInvoice, q.tax_amount AS taxAmount, q.total_amount AS totalAmount,
              u.full_name AS preparedByName, q.created_at AS createdAt
       FROM quotations q
       INNER JOIN customers c ON c.id = q.customer_id
       INNER JOIN users u ON u.id = q.prepared_by
       ${whereSql}
       ORDER BY q.issue_date DESC, q.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const total = Number(countRows[0]?.total || 0);
    return res.json({ ok: true, quotations, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get("/:id", requirePermission("quotations.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de cotización inválido." });
  try {
    const quotation = await getQuotationDetail(pool, parsedId.data);
    if (!quotation) return res.status(404).json({ ok: false, message: "Cotización no encontrada." });
    return res.json({ ok: true, quotation });
  } catch (error) { return next(error); }
});

router.post("/", requirePermission("quotations.create"), async (req, res, next) => {
  const parsed = quotationInputSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de cotización inválidos.", errors: parsed.error.flatten() });
  const data = parsed.data;
  const issueDate = data.issueDate || todayMexico();
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const relation = await validateCustomerAndProspect(connection, data.customerId, data.prospectId ?? null);
    if (relation.error) { await connection.rollback(); return res.status(400).json({ ok: false, message: relation.error }); }

    const normalizedItems = await prepareQuotationItems(connection, data.items, issueDate);
    const totals = calculateQuotation(normalizedItems, { discountAmount: data.discountAmount, taxRate: data.taxRate });
    const temporaryNumber = `TMP-${randomUUID()}`;
    const [result] = await connection.execute(
      `INSERT INTO quotations
        (quotation_number, customer_id, prospect_id, issue_date, valid_until, status,
         subtotal, discount_amount, tax_rate, requires_invoice, tax_amount, total_amount, terms, prepared_by)
       VALUES (?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [temporaryNumber, data.customerId, data.prospectId ?? null, issueDate, data.validUntil ?? null,
        totals.subtotal, totals.discountAmount, totals.taxRate, data.requiresInvoice, totals.taxAmount,
        totals.totalAmount, data.terms ?? null, req.auth.userId]
    );
    const quotationNumber = `COT-${issueDate.slice(0, 4)}-${String(result.insertId).padStart(6, "0")}`;
    await connection.execute("UPDATE quotations SET quotation_number = ? WHERE id = ?", [quotationNumber, result.insertId]);
    await insertQuotationItems(connection, result.insertId, totals.items);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "quotations", entityId: result.insertId,
      action: "CREATE", newValues: {
        quotationNumber, customerId: data.customerId, prospectId: data.prospectId ?? null,
        itemCount: totals.items.length, subtotal: totals.subtotal,
        requiresInvoice: data.requiresInvoice, discountAmount: totals.discountAmount, taxRate: totals.taxRate,
        taxAmount: totals.taxAmount, totalAmount: totals.totalAmount
      }, ipAddress: req.ip
    });
    await connection.commit();
    return res.status(201).json({
      ok: true, message: "Cotización creada como borrador.",
      quotationId: result.insertId, quotationNumber, totals: {
        subtotal: totals.subtotal, discountAmount: totals.discountAmount,
        requiresInvoice: data.requiresInvoice, taxRate: totals.taxRate, taxAmount: totals.taxAmount, totalAmount: totals.totalAmount
      }
    });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error instanceof RangeError) return res.status(400).json({ ok: false, message: error.message });
    if (error?.status) return res.status(error.status).json({ ok: false, message: error.message });
    if (isDuplicateKey(error)) return res.status(409).json({ ok: false, message: "No fue posible asignar el folio de la cotización. Intenta nuevamente." });
    return next(error);
  } finally { connection?.release(); }
});

router.put("/:id", requirePermission("quotations.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = quotationInputSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o datos de cotización inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const data = parsed.data;
  const issueDate = data.issueDate || todayMexico();
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [oldRows] = await connection.execute("SELECT * FROM quotations WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!oldRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Cotización no encontrada." }); }
    if (oldRows[0].status !== "DRAFT") { await connection.rollback(); return res.status(409).json({ ok: false, message: "Solo se pueden editar cotizaciones en estado DRAFT." }); }
    const relation = await validateCustomerAndProspect(connection, data.customerId, data.prospectId ?? null);
    if (relation.error) { await connection.rollback(); return res.status(400).json({ ok: false, message: relation.error }); }
    const normalizedItems = await prepareQuotationItems(connection, data.items, issueDate);
    const totals = calculateQuotation(normalizedItems, { discountAmount: data.discountAmount, taxRate: data.taxRate });
    await connection.execute(
      `UPDATE quotations SET customer_id = ?, prospect_id = ?, issue_date = ?, valid_until = ?,
         subtotal = ?, discount_amount = ?, tax_rate = ?, requires_invoice = ?, tax_amount = ?, total_amount = ?, terms = ?
       WHERE id = ?`,
      [data.customerId, data.prospectId ?? null, issueDate, data.validUntil ?? null,
        totals.subtotal, totals.discountAmount, totals.taxRate, data.requiresInvoice, totals.taxAmount,
        totals.totalAmount, data.terms ?? null, parsedId.data]
    );
    await connection.execute("DELETE FROM quotation_items WHERE quotation_id = ?", [parsedId.data]);
    await insertQuotationItems(connection, parsedId.data, totals.items);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "quotations", entityId: parsedId.data,
      action: "UPDATE_DRAFT", oldValues: {
        customerId: oldRows[0].customer_id, subtotal: oldRows[0].subtotal,
        discountAmount: oldRows[0].discount_amount, taxAmount: oldRows[0].tax_amount,
        totalAmount: oldRows[0].total_amount
      }, newValues: {
        customerId: data.customerId, itemCount: totals.items.length,
        subtotal: totals.subtotal, discountAmount: totals.discountAmount,
        requiresInvoice: data.requiresInvoice, taxRate: totals.taxRate, taxAmount: totals.taxAmount, totalAmount: totals.totalAmount
      }, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Borrador de cotización actualizado.", quotationId: parsedId.data, totals });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error instanceof RangeError) return res.status(400).json({ ok: false, message: error.message });
    if (error?.status) return res.status(error.status).json({ ok: false, message: error.message });
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/:id/status", (req, res, next) => {
  const requestedStatus = req.body?.status;
  const permission = requestedStatus === "SENT" ? "quotations.update" : "quotations.approve";
  return requirePermission(permission)(req, res, next);
}, async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = statusSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado inválido.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, quotation_number, status, valid_until FROM quotations WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Cotización no encontrada." }); }
    const current = rows[0];
    const nextStatus = parsed.data.status;
    let allowed = false;
    if (current.status === "DRAFT" && nextStatus === "SENT") allowed = true;
    if (current.status === "SENT" && ["ACCEPTED", "REJECTED"].includes(nextStatus)) allowed = true;
    if (current.status === "SENT" && nextStatus === "EXPIRED" && current.valid_until && String(current.valid_until).slice(0, 10) < todayMexico()) allowed = true;
    if (!allowed) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: `Transición de estado no permitida: ${current.status} → ${nextStatus}.` });
    }
    await connection.execute("UPDATE quotations SET status = ? WHERE id = ?", [nextStatus, parsedId.data]);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "quotations", entityId: parsedId.data,
      action: "STATUS_CHANGED", oldValues: { status: current.status },
      newValues: { status: nextStatus, quotationNumber: current.quotation_number }, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: `Cotización actualizada a ${nextStatus}.`, quotationId: parsedId.data, status: nextStatus });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

export default router;
