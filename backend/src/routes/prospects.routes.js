import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const optionalEmail = z.string().trim().email().max(190).transform((value) => value.toLowerCase()).nullable().optional();

const createProspectSchema = z.object({
  customerId: z.coerce.number().int().positive().safe().nullable().optional(),
  prospectName: z.string().trim().min(2).max(180),
  contactName: optionalText(150),
  phone: optionalText(40),
  email: optionalEmail,
  serviceInterest: optionalText(180),
  stage: z.enum(["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "LOST"]).default("NEW"),
  estimatedValue: z.coerce.number().nonnegative().max(999999999999).nullable().optional(),
  nextFollowUpAt: z.string().datetime({ offset: true }).nullable().optional(),
  notes: optionalText(6000)
});

const updateProspectSchema = z.object({
  customerId: z.coerce.number().int().positive().safe().nullable().optional(),
  prospectName: z.string().trim().min(2).max(180).optional(),
  contactName: optionalText(150),
  phone: optionalText(40),
  email: optionalEmail,
  serviceInterest: optionalText(180),
  stage: z.enum(["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "LOST"]).optional(),
  estimatedValue: z.coerce.number().nonnegative().max(999999999999).nullable().optional(),
  nextFollowUpAt: z.string().datetime({ offset: true }).nullable().optional(),
  notes: optionalText(6000)
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");

const convertSchema = z.object({
  customerType: z.enum(["INDIVIDUAL", "COMPANY"]).default("INDIVIDUAL"),
  businessName: z.string().trim().min(2).max(180).optional(),
  taxId: z.string().trim().min(1).max(20).transform((value) => value.toUpperCase()).nullable().optional(),
  streetAddress: optionalText(220),
  neighborhood: optionalText(120),
  municipality: optionalText(120),
  state: optionalText(120),
  postalCode: optionalText(12),
  notes: optionalText(6000)
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  stage: z.enum(["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "WON", "LOST", "ALL"]).default("ALL"),
  dueFollowUpsOnly: z.enum(["true", "false"]).default("false")
});

const fieldMap = {
  customerId: "customer_id",
  prospectName: "prospect_name",
  contactName: "contact_name",
  phone: "phone",
  email: "email",
  serviceInterest: "service_interest",
  stage: "stage",
  estimatedValue: "estimated_value",
  nextFollowUpAt: "next_follow_up_at",
  notes: "notes"
};

router.get(
  "/",
  requirePermission("prospects.manage"),
  async (req, res, next) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ ok: false, message: "Parámetros de búsqueda inválidos.", errors: parsed.error.flatten() });
    const { page, pageSize, q, stage, dueFollowUpsOnly } = parsed.data;
    const conditions = [];
    const params = [];
    if (stage !== "ALL") { conditions.push("p.stage = ?"); params.push(stage); }
    if (q) {
      conditions.push("(p.prospect_name LIKE ? OR p.contact_name LIKE ? OR p.email LIKE ? OR p.phone LIKE ? OR p.service_interest LIKE ?)");
      const term = `%${q}%`;
      params.push(term, term, term, term, term);
    }
    if (dueFollowUpsOnly === "true") {
      conditions.push("p.next_follow_up_at IS NOT NULL AND p.next_follow_up_at <= CURRENT_TIMESTAMP AND p.stage NOT IN ('WON','LOST')");
    }
    const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const offset = (page - 1) * pageSize;
    try {
      const [countRows] = await pool.execute(`SELECT COUNT(*) AS total FROM prospects p ${whereSql}`, params);
      const [rows] = await pool.execute(
        `SELECT p.id, p.customer_id AS customerId, c.business_name AS customerName,
                p.prospect_name AS prospectName, p.contact_name AS contactName,
                p.phone, p.email, p.service_interest AS serviceInterest,
                p.stage, p.estimated_value AS estimatedValue,
                p.next_follow_up_at AS nextFollowUpAt, p.notes,
                p.created_at AS createdAt, p.updated_at AS updatedAt
         FROM prospects p
         LEFT JOIN customers c ON c.id = p.customer_id
         ${whereSql}
         ORDER BY (p.next_follow_up_at IS NULL) ASC, p.next_follow_up_at ASC, p.created_at DESC
         LIMIT ? OFFSET ?`,
        [...params, pageSize, offset]
      );
      const total = Number(countRows[0]?.total || 0);
      return res.json({ ok: true, prospects: rows, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
    } catch (error) { return next(error); }
  }
);

router.get(
  "/:id",
  requirePermission("prospects.manage"),
  async (req, res, next) => {
    const parsedId = idSchema.safeParse(req.params.id);
    if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de prospecto inválido." });
    try {
      const [rows] = await pool.execute(
        `SELECT p.id, p.customer_id AS customerId, c.business_name AS customerName,
                p.prospect_name AS prospectName, p.contact_name AS contactName,
                p.phone, p.email, p.service_interest AS serviceInterest,
                p.stage, p.estimated_value AS estimatedValue,
                p.next_follow_up_at AS nextFollowUpAt, p.notes,
                p.created_at AS createdAt, p.updated_at AS updatedAt
         FROM prospects p LEFT JOIN customers c ON c.id = p.customer_id
         WHERE p.id = ? LIMIT 1`,
        [parsedId.data]
      );
      if (!rows.length) return res.status(404).json({ ok: false, message: "Prospecto no encontrado." });
      return res.json({ ok: true, prospect: rows[0] });
    } catch (error) { return next(error); }
  }
);

router.post(
  "/",
  requirePermission("prospects.manage"),
  async (req, res, next) => {
    const parsed = createProspectSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos del prospecto inválidos.", errors: parsed.error.flatten() });
    const data = parsed.data;
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      if (data.customerId) {
        const [customerRows] = await connection.execute("SELECT id FROM customers WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE", [data.customerId]);
        if (!customerRows.length) {
          await connection.rollback();
          return res.status(400).json({ ok: false, message: "El cliente relacionado no existe o está inactivo." });
        }
      }
      const [result] = await connection.execute(
        `INSERT INTO prospects
          (customer_id, prospect_name, contact_name, phone, email, service_interest,
           stage, estimated_value, next_follow_up_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [data.customerId ?? null, data.prospectName, data.contactName ?? null, data.phone ?? null,
          data.email ?? null, data.serviceInterest ?? null, data.stage, data.estimatedValue ?? null,
          data.nextFollowUpAt ? new Date(data.nextFollowUpAt) : null, data.notes ?? null]
      );
      await writeAudit(connection, {
        userId: req.auth.userId, entityName: "prospects", entityId: result.insertId, action: "CREATE",
        newValues: { prospectName: data.prospectName, stage: data.stage, serviceInterest: data.serviceInterest ?? null }, ipAddress: req.ip
      });
      await connection.commit();
      return res.status(201).json({ ok: true, message: "Prospecto registrado correctamente.", prospectId: result.insertId });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally { connection?.release(); }
  }
);

router.patch(
  "/:id",
  requirePermission("prospects.manage"),
  async (req, res, next) => {
    const parsedId = idSchema.safeParse(req.params.id);
    const parsed = updateProspectSchema.safeParse(req.body);
    if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de actualización inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
    const data = parsed.data;
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [currentRows] = await connection.execute("SELECT * FROM prospects WHERE id = ? LIMIT 1 FOR UPDATE", [parsedId.data]);
      if (!currentRows.length) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Prospecto no encontrado." });
      }
      if (data.customerId) {
        const [customerRows] = await connection.execute("SELECT id FROM customers WHERE id = ? AND is_active = TRUE LIMIT 1", [data.customerId]);
        if (!customerRows.length) {
          await connection.rollback();
          return res.status(400).json({ ok: false, message: "El cliente relacionado no existe o está inactivo." });
        }
      }
      const updates = Object.entries(data).filter(([key]) => fieldMap[key]);
      const assignments = updates.map(([key]) => `${fieldMap[key]} = ?`).join(", ");
      const values = updates.map(([key, value]) => key === "nextFollowUpAt" && value ? new Date(value) : (value ?? null));
      if (updates.length) await connection.execute(`UPDATE prospects SET ${assignments} WHERE id = ?`, [...values, parsedId.data]);
      await writeAudit(connection, {
        userId: req.auth.userId, entityName: "prospects", entityId: parsedId.data, action: "UPDATE",
        oldValues: { prospectName: currentRows[0].prospect_name, stage: currentRows[0].stage, customerId: currentRows[0].customer_id },
        newValues: data, ipAddress: req.ip
      });
      await connection.commit();
      return res.json({ ok: true, message: "Prospecto actualizado correctamente." });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally { connection?.release(); }
  }
);

router.post(
  "/:id/convert",
  requirePermission("prospects.manage"),
  requirePermission("customers.create"),
  async (req, res, next) => {
    const parsedId = idSchema.safeParse(req.params.id);
    const parsed = convertSchema.safeParse(req.body);
    if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de conversión inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [prospectRows] = await connection.execute("SELECT * FROM prospects WHERE id = ? LIMIT 1 FOR UPDATE", [parsedId.data]);
      if (!prospectRows.length) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Prospecto no encontrado." });
      }
      const prospect = prospectRows[0];
      if (prospect.customer_id) {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "El prospecto ya está vinculado a un cliente.", customerId: prospect.customer_id });
      }
      if (prospect.stage === "LOST") {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "No se puede convertir un prospecto marcado como perdido." });
      }

      const data = parsed.data;
      if (data.taxId) {
        const [duplicateRows] = await connection.execute("SELECT id FROM customers WHERE tax_id = ? LIMIT 1 FOR UPDATE", [data.taxId]);
        if (duplicateRows.length) {
          await connection.rollback();
          return res.status(409).json({ ok: false, message: "Ya existe un cliente con ese RFC o identificador fiscal.", customerId: duplicateRows[0].id });
        }
      }

      const businessName = data.businessName || prospect.prospect_name;
      const [customerResult] = await connection.execute(
        `INSERT INTO customers
          (customer_type, business_name, tax_id, email, phone, street_address,
           neighborhood, municipality, state, postal_code, notes, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
        [data.customerType, businessName, data.taxId ?? null, prospect.email, prospect.phone,
          data.streetAddress ?? null, data.neighborhood ?? null, data.municipality ?? null,
          data.state ?? null, data.postalCode ?? null, data.notes ?? prospect.notes]
      );
      const customerId = customerResult.insertId;
      if (prospect.contact_name || prospect.email || prospect.phone) {
        await connection.execute(
          `INSERT INTO customer_contacts (customer_id, full_name, email, phone, is_primary)
           VALUES (?, ?, ?, ?, TRUE)`,
          [customerId, prospect.contact_name || businessName, prospect.email, prospect.phone]
        );
      }
      await connection.execute("UPDATE prospects SET customer_id = ?, stage = 'WON' WHERE id = ?", [customerId, parsedId.data]);

      await writeAudit(connection, {
        userId: req.auth.userId, entityName: "customers", entityId: customerId, action: "CREATED_FROM_PROSPECT",
        newValues: { businessName, customerType: data.customerType, prospectId: parsedId.data }, ipAddress: req.ip
      });
      await writeAudit(connection, {
        userId: req.auth.userId, entityName: "prospects", entityId: parsedId.data, action: "CONVERTED",
        oldValues: { stage: prospect.stage, customerId: prospect.customer_id },
        newValues: { stage: "WON", customerId }, ipAddress: req.ip
      });
      await connection.commit();
      return res.status(201).json({ ok: true, message: "Prospecto convertido en cliente correctamente.", customerId, prospectId: parsedId.data });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ ok: false, message: "El registro coincide con un dato único existente." });
      return next(error);
    } finally { connection?.release(); }
  }
);

export default router;
