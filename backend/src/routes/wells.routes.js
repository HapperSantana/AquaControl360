import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { WELL_TRANSITIONS } from "../utils/project-rules.js";

const router = Router();
router.use(authenticate);
const idSchema = z.coerce.number().int().positive().safe();
const statuses = ["PLANNED", "DRILLING", "CONSTRUCTION", "CLEANING", "TESTING", "EQUIPPED", "ACTIVE", "INACTIVE", "CLOSED"];
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const optionalNumber = (max = 100000) => z.coerce.number().finite().min(0).max(max).nullable().optional();
const optionalLatitude = z.coerce.number().finite().min(-90).max(90).nullable().optional();
const optionalLongitude = z.coerce.number().finite().min(-180).max(180).nullable().optional();
const updateSchema = z.object({
  name: optionalText(150),
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  plannedDepthM: optionalNumber(),
  actualDepthM: optionalNumber(),
  diameterMm: optionalNumber(),
  staticLevelM: optionalNumber(),
  dynamicLevelM: optionalNumber(),
  technicalNotes: optionalText(12000)
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");
const statusSchema = z.object({ status: z.enum(statuses) }).strict();
const fieldMap = {
  name: "name", latitude: "latitude", longitude: "longitude", plannedDepthM: "planned_depth_m",
  actualDepthM: "actual_depth_m", diameterMm: "diameter_mm", staticLevelM: "static_level_m",
  dynamicLevelM: "dynamic_level_m", technicalNotes: "technical_notes"
};

router.get("/:id", requirePermission("projects.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de pozo inválido." });
  try {
    const [rows] = await pool.execute(
      `SELECT w.id, w.project_id AS projectId, p.project_code AS projectCode,
              p.name AS projectName, p.customer_id AS customerId, c.business_name AS customerName,
              w.well_code AS wellCode, w.name, w.latitude, w.longitude,
              w.planned_depth_m AS plannedDepthM, w.actual_depth_m AS actualDepthM,
              w.diameter_mm AS diameterMm, w.static_level_m AS staticLevelM,
              w.dynamic_level_m AS dynamicLevelM, w.status,
              w.technical_notes AS technicalNotes, w.created_at AS createdAt,
              w.updated_at AS updatedAt
       FROM wells w INNER JOIN projects p ON p.id = w.project_id
       INNER JOIN customers c ON c.id = p.customer_id
       WHERE w.id = ? LIMIT 1`, [parsedId.data]
    );
    if (!rows.length) return res.status(404).json({ ok: false, message: "Pozo no encontrado." });
    return res.json({ ok: true, well: rows[0] });
  } catch (error) { return next(error); }
});

router.patch("/:id", requirePermission("projects.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = updateSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o datos de pozo inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const entries = Object.entries(parsed.data);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [oldRows] = await connection.execute("SELECT * FROM wells WHERE id = ? LIMIT 1 FOR UPDATE", [parsedId.data]);
    if (!oldRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Pozo no encontrado." }); }
    const oldWell = oldRows[0];
    const latitude = Object.hasOwn(parsed.data, "latitude") ? parsed.data.latitude : oldWell.latitude;
    const longitude = Object.hasOwn(parsed.data, "longitude") ? parsed.data.longitude : oldWell.longitude;
    if ((latitude == null) !== (longitude == null)) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "La ubicación requiere latitud y longitud." });
    }
    const fields = entries.map(([key]) => fieldMap[key]);
    const values = entries.map(([, value]) => value === "" ? null : value);
    await connection.execute(
      `UPDATE wells SET ${fields.map((field) => `\`${field}\` = ?`).join(", ")} WHERE id = ?`,
      [...values, parsedId.data]
    );
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "wells", entityId: parsedId.data,
      action: "UPDATE", oldValues: Object.fromEntries(entries.map(([key]) => [key, oldWell[fieldMap[key]]])),
      newValues: parsed.data, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Información técnica del pozo actualizada.", wellId: parsedId.data });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/:id/status", requirePermission("projects.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = statusSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado de pozo inválido." });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, status FROM wells WHERE id = ? LIMIT 1 FOR UPDATE", [parsedId.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Pozo no encontrado." }); }
    const current = rows[0].status;
    const nextStatus = parsed.data.status;
    if (!(WELL_TRANSITIONS[current] || []).includes(nextStatus)) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: `Transición de pozo no permitida: ${current} → ${nextStatus}.` });
    }
    await connection.execute("UPDATE wells SET status = ? WHERE id = ?", [nextStatus, parsedId.data]);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "wells", entityId: parsedId.data,
      action: "STATUS_CHANGED", oldValues: { status: current }, newValues: { status: nextStatus }, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Estado del pozo actualizado.", wellId: parsedId.data, status: nextStatus });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

export default router;
