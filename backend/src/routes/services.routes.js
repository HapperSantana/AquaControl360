import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const codeSchema = z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/).transform((value) => value.toUpperCase());
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Fecha inválida.");
const createServiceSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(6000).nullable().optional(),
  defaultUnit: z.string().trim().min(1).max(30),
  serviceGroup: z.string().trim().max(80).nullable().optional()
}).strict();
const updateServiceSchema = z.object({
  code: codeSchema.optional(),
  name: z.string().trim().min(2).max(150).optional(),
  description: z.string().trim().max(6000).nullable().optional(),
  defaultUnit: z.string().trim().min(1).max(30).optional(),
  serviceGroup: z.string().trim().max(80).nullable().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");
const statusSchema = z.object({ isActive: z.boolean() }).strict();
const rateSchema = z.object({
  unit: z.string().trim().min(1).max(30),
  unitPrice: z.coerce.number().finite().min(0).max(999999999999.99),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()).default("MXN"),
  validFrom: dateSchema,
  validTo: dateSchema.nullable().optional(),
  notes: z.string().trim().max(255).nullable().optional()
}).strict().refine((value) => !value.validTo || value.validTo >= value.validFrom, {
  path: ["validTo"], message: "La vigencia final no puede ser anterior a la inicial."
});
const listSchema = z.object({
  q: z.string().trim().max(120).optional(),
  group: z.string().trim().max(80).optional(),
  isActive: z.enum(["true", "false", "all"]).default("true"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50)
});

const serviceFieldMap = {
  code: "code", name: "name", description: "description",
  defaultUnit: "default_unit", serviceGroup: "service_group"
};

function isDuplicateKey(error) { return error?.code === "ER_DUP_ENTRY"; }
function todayMexico() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
}

router.get("/", requirePermission("services.read"), async (req, res, next) => {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Parámetros de búsqueda inválidos.", errors: parsed.error.flatten() });
  const { q, group, isActive, page, pageSize } = parsed.data;
  const conditions = [];
  const params = [];
  if (isActive !== "all") { conditions.push("s.is_active = ?"); params.push(isActive === "true"); }
  if (group) { conditions.push("s.service_group = ?"); params.push(group); }
  if (q) {
    conditions.push("(s.code LIKE ? OR s.name LIKE ? OR s.description LIKE ?)");
    const term = `%${q}%`;
    params.push(term, term, term);
  }
  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const offset = (page - 1) * pageSize;
  try {
    const [countRows] = await pool.execute(`SELECT COUNT(*) AS total FROM service_catalog s ${whereSql}`, params);
    const [services] = await pool.execute(
      `SELECT s.id, s.code, s.name, s.description, s.default_unit AS defaultUnit,
              s.service_group AS serviceGroup, s.is_active AS isActive,
              (SELECT COUNT(*) FROM service_rates sr WHERE sr.service_id = s.id) AS rateCount,
              (SELECT sr.unit_price FROM service_rates sr
               WHERE sr.service_id = s.id AND sr.valid_from <= ?
                 AND (sr.valid_to IS NULL OR sr.valid_to >= ?)
               ORDER BY sr.valid_from DESC, sr.id DESC LIMIT 1) AS currentUnitPrice
       FROM service_catalog s ${whereSql}
       ORDER BY s.service_group, s.name LIMIT ? OFFSET ?`,
      [todayMexico(), todayMexico(), ...params, pageSize, offset]
    );
    const total = Number(countRows[0]?.total || 0);
    return res.json({ ok: true, services, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get("/:id/rates", requirePermission("services.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de servicio inválido." });
  const asOf = req.query.asOf || todayMexico();
  if (typeof asOf !== "string" || !dateSchema.safeParse(asOf).success) {
    return res.status(400).json({ ok: false, message: "La fecha asOf debe tener formato YYYY-MM-DD." });
  }
  try {
    const [serviceRows] = await pool.execute("SELECT id, code, name FROM service_catalog WHERE id = ? LIMIT 1", [parsedId.data]);
    if (!serviceRows.length) return res.status(404).json({ ok: false, message: "Servicio no encontrado." });
    const [rates] = await pool.execute(
      `SELECT id, service_id AS serviceId, unit, unit_price AS unitPrice, currency,
              valid_from AS validFrom, valid_to AS validTo, notes,
              (valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)) AS isEffective
       FROM service_rates WHERE service_id = ? ORDER BY valid_from DESC, id DESC`,
      [asOf, asOf, parsedId.data]
    );
    return res.json({ ok: true, service: serviceRows[0], asOf, rates });
  } catch (error) { return next(error); }
});

router.get("/:id", requirePermission("services.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de servicio inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT id, code, name, description, default_unit AS defaultUnit,
              service_group AS serviceGroup, is_active AS isActive,
              created_at AS createdAt, updated_at AS updatedAt
       FROM service_catalog WHERE id = ? LIMIT 1`, [parsedId.data]
    );
    if (!rows.length) return res.status(404).json({ ok: false, message: "Servicio no encontrado." });
    return res.json({ ok: true, service: rows[0] });
  } catch (error) { return next(error); }
});

router.post("/", requirePermission("services.manage"), async (req, res, next) => {
  const parsed = createServiceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de servicio inválidos.", errors: parsed.error.flatten() });
  const data = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `INSERT INTO service_catalog (code, name, description, default_unit, service_group, is_active)
       VALUES (?, ?, ?, ?, ?, TRUE)`,
      [data.code, data.name, data.description ?? null, data.defaultUnit, data.serviceGroup ?? null]
    );
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "service_catalog", entityId: result.insertId,
      action: "CREATE", newValues: data, ipAddress: req.ip
    });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Servicio registrado correctamente.", serviceId: result.insertId });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (isDuplicateKey(error)) return res.status(409).json({ ok: false, message: "Ya existe un servicio con ese código." });
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/:id", requirePermission("services.manage"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = updateServiceSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Servicio o datos de actualización inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const entries = Object.entries(parsed.data);
  const fields = entries.map(([key]) => serviceFieldMap[key]);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [oldRows] = await connection.execute("SELECT * FROM service_catalog WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!oldRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Servicio no encontrado." }); }
    const values = entries.map(([, value]) => value);
    await connection.execute(`UPDATE service_catalog SET ${fields.map((field) => `\`${field}\` = ?`).join(", ")} WHERE id = ?`, [...values, parsedId.data]);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "service_catalog", entityId: parsedId.data,
      action: "UPDATE", oldValues: oldRows[0], newValues: parsed.data, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Servicio actualizado correctamente." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (isDuplicateKey(error)) return res.status(409).json({ ok: false, message: "Ya existe un servicio con ese código." });
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/:id/status", requirePermission("services.manage"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = statusSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado inválido." });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, is_active FROM service_catalog WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Servicio no encontrado." }); }
    await connection.execute("UPDATE service_catalog SET is_active = ? WHERE id = ?", [parsed.data.isActive, parsedId.data]);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "service_catalog", entityId: parsedId.data,
      action: "STATUS_UPDATED", oldValues: { isActive: Boolean(rows[0].is_active) },
      newValues: { isActive: parsed.data.isActive }, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: parsed.data.isActive ? "Servicio activado." : "Servicio desactivado." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.post("/:id/rates", requirePermission("service_rates.manage"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = rateSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Servicio o tarifa inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const data = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [services] = await connection.execute("SELECT id, code, name FROM service_catalog WHERE id = ? AND is_active = TRUE FOR UPDATE", [parsedId.data]);
    if (!services.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Servicio no encontrado o inactivo." }); }
    const endForCompare = data.validTo ?? "9999-12-31";
    const [overlaps] = await connection.execute(
      `SELECT id FROM service_rates
       WHERE service_id = ?
         AND valid_from <= ?
         AND (valid_to IS NULL OR valid_to >= ?)
       LIMIT 1 FOR UPDATE`,
      [parsedId.data, endForCompare, data.validFrom]
    );
    if (overlaps.length) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: "La vigencia de esta tarifa se traslapa con otra tarifa del mismo servicio." });
    }
    const [result] = await connection.execute(
      `INSERT INTO service_rates (service_id, unit, unit_price, currency, valid_from, valid_to, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [parsedId.data, data.unit, data.unitPrice.toFixed(2), data.currency, data.validFrom, data.validTo ?? null, data.notes ?? null]
    );
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "service_rates", entityId: result.insertId,
      action: "CREATE", newValues: { serviceId: parsedId.data, ...data }, ipAddress: req.ip
    });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Tarifa registrada correctamente.", rateId: result.insertId });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

export default router;
