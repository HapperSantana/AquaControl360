import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { env } from "../config/env.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { canTransitionStudy, STUDY_STATUSES, nextStudyPointCode, studyCodeForId } from "../utils/study-rules.js";
import { ensureStorageDirectory, resolveStoragePath, removeStoredFile } from "../utils/file-storage.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Fecha inválida; utiliza YYYY-MM-DD.");
const dateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/).refine((value) => !Number.isNaN(Date.parse(value.replace(" ", "T"))), "Fecha y hora inválida; utiliza YYYY-MM-DD HH:mm:ss.");
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const optionalPositive = (max = 100000) => z.coerce.number().finite().min(0).max(max).nullable().optional();
const optionalLatitude = z.coerce.number().finite().min(-90).max(90).nullable().optional();
const optionalLongitude = z.coerce.number().finite().min(-180).max(180).nullable().optional();

const createStudySchema = z.object({
  customerId: z.coerce.number().int().positive().safe(),
  projectId: z.coerce.number().int().positive().safe().nullable().optional(),
  workOrderId: z.coerce.number().int().positive().safe().nullable().optional(),
  siteName: z.string().trim().min(2).max(180),
  siteAddress: optionalText(255),
  municipality: optionalText(120),
  state: optionalText(120),
  studyDate: dateSchema,
  leadSpecialistId: z.coerce.number().int().positive().safe().nullable().optional(),
  generalNotes: optionalText(12000)
}).strict().superRefine((value, context) => {
  if (value.workOrderId != null && value.projectId == null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["projectId"], message: "Una orden de trabajo debe estar asociada a un proyecto." });
  }
});

const updateStudySchema = z.object({
  siteName: z.string().trim().min(2).max(180).optional(),
  siteAddress: optionalText(255),
  municipality: optionalText(120),
  state: optionalText(120),
  studyDate: dateSchema.optional(),
  leadSpecialistId: z.coerce.number().int().positive().safe().nullable().optional(),
  generalNotes: optionalText(12000)
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");

const statusSchema = z.object({ status: z.enum(STUDY_STATUSES) }).strict();
const visitSchema = z.object({
  visitDatetime: dateTimeSchema,
  weatherConditions: optionalText(150),
  siteAccessNotes: optionalText(5000),
  fieldNotes: optionalText(12000)
}).strict();
const pointSchema = z.object({
  pointCode: z.string().trim().min(1).max(30).optional(),
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  estimatedDepthM: optionalPositive(100000),
  subsurfaceDescription: optionalText(12000),
  waterPotentialNotes: optionalText(12000),
  riskNotes: optionalText(12000),
  recommendation: optionalText(12000),
  isRecommended: z.boolean().default(false)
}).strict().superRefine((value, context) => {
  if ((value.latitude == null) !== (value.longitude == null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["longitude"], message: "Debes proporcionar latitud y longitud juntas." });
  }
});
const pointUpdateSchema = z.object({
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  estimatedDepthM: optionalPositive(100000),
  subsurfaceDescription: optionalText(12000),
  waterPotentialNotes: optionalText(12000),
  riskNotes: optionalText(12000),
  recommendation: optionalText(12000),
  isRecommended: z.boolean().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.").superRefine((value, context) => {
  if (Object.hasOwn(value, "latitude") !== Object.hasOwn(value, "longitude")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["longitude"], message: "Envía latitud y longitud juntas." });
  }
  if (Object.hasOwn(value, "latitude") && Object.hasOwn(value, "longitude") && ((value.latitude == null) !== (value.longitude == null))) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["longitude"], message: "La latitud y longitud deben ser ambas nulas o ambas numéricas." });
  }
});

const studyStatuses = new Set(STUDY_STATUSES);
const fieldMap = {
  siteName: "site_name",
  siteAddress: "site_address",
  municipality: "municipality",
  state: "state",
  studyDate: "study_date",
  leadSpecialistId: "lead_specialist_id",
  generalNotes: "general_notes"
};
const pointFieldMap = {
  latitude: "latitude",
  longitude: "longitude",
  estimatedDepthM: "estimated_depth_m",
  subsurfaceDescription: "subsurface_description",
  waterPotentialNotes: "water_potential_notes",
  riskNotes: "risk_notes",
  recommendation: "recommendation",
  isRecommended: "is_recommended"
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_STUDY_IMAGE_MB * 1024 * 1024, files: 1 },
  fileFilter(_req, file, callback) {
    const allowed = new Set(["image/jpeg", "image/png"]);
    if (!allowed.has(file.mimetype)) return callback(new Error("Formato no permitido. Sube una imagen JPG o PNG."));
    callback(null, true);
  }
});

function handleImageUpload(req, res, next) {
  upload.single("image")(req, res, (error) => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE"
      ? `La imagen supera el límite de ${env.MAX_STUDY_IMAGE_MB} MB.`
      : error.message || "No fue posible recibir la imagen.";
    return res.status(400).json({ ok: false, message });
  });
}

function dateYearInMexico(value) {
  const date = value instanceof Date ? value : new Date(`${value}T12:00:00Z`);
  return new Intl.DateTimeFormat("en", { timeZone: "America/Mexico_City", year: "numeric" }).format(date);
}
function duplicateKey(error) { return error?.code === "ER_DUP_ENTRY"; }
function normalizeNullable(value) { return value == null || value === "" ? null : value; }
function isValidImageBuffer(buffer, mimeType) {
  if (mimeType === "image/jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === "image/png") return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return false;
}

async function getStudyDetail(executor, studyId) {
  const [studyRows] = await executor.execute(
    `SELECT s.id, s.study_code AS studyCode, s.customer_id AS customerId,
            c.business_name AS customerName, s.project_id AS projectId,
            p.project_code AS projectCode, s.work_order_id AS workOrderId,
            wo.work_order_number AS workOrderNumber, s.site_name AS siteName,
            s.site_address AS siteAddress, s.municipality, s.state,
            s.study_date AS studyDate, s.status,
            s.lead_specialist_id AS leadSpecialistId,
            u.full_name AS specialistName, s.general_notes AS generalNotes,
            s.created_at AS createdAt, s.updated_at AS updatedAt
     FROM localization_studies s
     INNER JOIN customers c ON c.id = s.customer_id
     LEFT JOIN projects p ON p.id = s.project_id
     LEFT JOIN work_orders wo ON wo.id = s.work_order_id
     LEFT JOIN users u ON u.id = s.lead_specialist_id
     WHERE s.id = ? LIMIT 1`, [studyId]
  );
  if (!studyRows.length) return null;
  const [visits] = await executor.execute(
    `SELECT v.id, v.study_id AS studyId, v.visit_datetime AS visitDatetime,
            v.visitor_user_id AS visitorUserId, u.full_name AS visitorName,
            v.weather_conditions AS weatherConditions,
            v.site_access_notes AS siteAccessNotes, v.field_notes AS fieldNotes,
            v.created_at AS createdAt
     FROM study_visits v INNER JOIN users u ON u.id = v.visitor_user_id
     WHERE v.study_id = ? ORDER BY v.visit_datetime DESC, v.id DESC`, [studyId]
  );
  const [points] = await executor.execute(
    `SELECT sp.id, sp.study_id AS studyId, sp.point_code AS pointCode,
            sp.latitude, sp.longitude, sp.estimated_depth_m AS estimatedDepthM,
            sp.subsurface_description AS subsurfaceDescription,
            sp.water_potential_notes AS waterPotentialNotes,
            sp.risk_notes AS riskNotes, sp.recommendation,
            sp.is_recommended AS isRecommended,
            sp.created_at AS createdAt, sp.updated_at AS updatedAt
     FROM study_points sp WHERE sp.study_id = ? ORDER BY sp.id`, [studyId]
  );
  const [images] = await executor.execute(
    `SELECT si.id, si.study_point_id AS studyPointId, sp.point_code AS pointCode,
            si.file_name AS fileName, si.storage_path AS storagePath,
            si.mime_type AS mimeType, si.file_size_bytes AS fileSizeBytes,
            si.sha256_hash AS sha256Hash, si.device_model AS deviceModel,
            si.captured_at AS capturedAt, si.caption,
            si.created_at AS createdAt
     FROM study_images si INNER JOIN study_points sp ON sp.id = si.study_point_id
     WHERE sp.study_id = ? ORDER BY si.created_at, si.id`, [studyId]
  );
  const [reports] = await executor.execute(
    `SELECT sr.id, sr.study_id AS studyId, sr.version_number AS versionNumber,
            sr.template_version AS templateVersion, sr.status,
            sr.prepared_by AS preparedBy, pu.full_name AS preparedByName,
            sr.approved_by AS approvedBy, au.full_name AS approvedByName,
            sr.approved_at AS approvedAt, sr.pdf_path AS pdfPath,
            sr.created_at AS createdAt, sr.updated_at AS updatedAt
     FROM study_reports sr
     INNER JOIN users pu ON pu.id = sr.prepared_by
     LEFT JOIN users au ON au.id = sr.approved_by
     WHERE sr.study_id = ? ORDER BY sr.version_number DESC`, [studyId]
  );
  return { ...studyRows[0], visits, points, images, reports };
}

async function ensureStudyRelation(executor, data) {
  const [customers] = await executor.execute("SELECT id FROM customers WHERE id = ? AND is_active = TRUE FOR UPDATE", [data.customerId]);
  if (!customers.length) return { ok: false, message: "El cliente no existe o está inactivo." };

  if (data.projectId != null) {
    const [projects] = await executor.execute("SELECT id, customer_id AS customerId FROM projects WHERE id = ? FOR UPDATE", [data.projectId]);
    if (!projects.length) return { ok: false, message: "El proyecto indicado no existe." };
    if (Number(projects[0].customerId) !== Number(data.customerId)) return { ok: false, message: "El proyecto no pertenece al cliente seleccionado." };
  }
  if (data.workOrderId != null) {
    const [orders] = await executor.execute("SELECT id, project_id AS projectId FROM work_orders WHERE id = ? FOR UPDATE", [data.workOrderId]);
    if (!orders.length || Number(orders[0].projectId) !== Number(data.projectId)) return { ok: false, message: "La orden de trabajo no pertenece al proyecto seleccionado." };
  }
  if (data.leadSpecialistId != null) {
    const [users] = await executor.execute(
      "SELECT id FROM users WHERE id = ? AND is_active = TRUE FOR UPDATE", [data.leadSpecialistId]
    );
    if (!users.length) return { ok: false, message: "El especialista indicado no existe o está inactivo." };
  }
  return { ok: true };
}

router.get("/studies", requirePermission("studies.read"), async (req, res, next) => {
  const schema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().max(120).optional(),
    status: z.enum(["ALL", ...STUDY_STATUSES]).default("ALL"),
    customerId: z.coerce.number().int().positive().safe().optional(),
    projectId: z.coerce.number().int().positive().safe().optional()
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Filtros de búsqueda inválidos.", errors: parsed.error.flatten() });
  const { page, pageSize, q, status, customerId, projectId } = parsed.data;
  const conditions = [];
  const params = [];
  if (status !== "ALL") { conditions.push("s.status = ?"); params.push(status); }
  if (customerId) { conditions.push("s.customer_id = ?"); params.push(customerId); }
  if (projectId) { conditions.push("s.project_id = ?"); params.push(projectId); }
  if (q) {
    conditions.push("(s.study_code LIKE ? OR s.site_name LIKE ? OR c.business_name LIKE ? OR s.municipality LIKE ?)");
    const term = `%${q}%`; params.push(term, term, term, term);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  try {
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM localization_studies s INNER JOIN customers c ON c.id = s.customer_id ${where}`,
      params
    );
    const [rows] = await pool.execute(
      `SELECT s.id, s.study_code AS studyCode, s.customer_id AS customerId,
              c.business_name AS customerName, s.project_id AS projectId,
              p.project_code AS projectCode, s.site_name AS siteName,
              s.municipality, s.state, s.study_date AS studyDate, s.status,
              u.full_name AS specialistName,
              (SELECT COUNT(*) FROM study_points sp WHERE sp.study_id = s.id) AS pointsCount,
              (SELECT COUNT(*) FROM study_reports sr WHERE sr.study_id = s.id) AS reportsCount,
              s.created_at AS createdAt, s.updated_at AS updatedAt
       FROM localization_studies s
       INNER JOIN customers c ON c.id = s.customer_id
       LEFT JOIN projects p ON p.id = s.project_id
       LEFT JOIN users u ON u.id = s.lead_specialist_id
       ${where}
       ORDER BY s.study_date DESC, s.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    );
    const total = Number(countRows[0]?.total || 0);
    return res.json({ ok: true, studies: rows, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.post("/studies", requirePermission("studies.create"), async (req, res, next) => {
  const parsed = createStudySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos del estudio inválidos.", errors: parsed.error.flatten() });
  const data = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const relation = await ensureStudyRelation(connection, data);
    if (!relation.ok) { await connection.rollback(); return res.status(400).json({ ok: false, message: relation.message }); }

    const [insert] = await connection.execute(
      `INSERT INTO localization_studies
       (customer_id, project_id, work_order_id, study_code, site_name, site_address,
        municipality, state, study_date, status, lead_specialist_id, general_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?)`,
      [data.customerId, data.projectId ?? null, data.workOrderId ?? null, `TMP-${randomUUID()}`,
        data.siteName, normalizeNullable(data.siteAddress), normalizeNullable(data.municipality),
        normalizeNullable(data.state), data.studyDate, data.leadSpecialistId ?? null, normalizeNullable(data.generalNotes)]
    );
    const studyCode = studyCodeForId(dateYearInMexico(data.studyDate), insert.insertId);
    await connection.execute("UPDATE localization_studies SET study_code = ? WHERE id = ?", [studyCode, insert.insertId]);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "localization_studies", entityId: insert.insertId,
      action: "CREATE", newValues: { ...data, studyCode }, ipAddress: req.ip
    });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Estudio de localización registrado.", studyId: insert.insertId, studyCode });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (duplicateKey(error)) return res.status(409).json({ ok: false, message: "Conflicto al generar el folio del estudio. Intenta nuevamente." });
    return next(error);
  } finally { connection?.release(); }
});

router.get("/studies/:studyId", requirePermission("studies.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de estudio inválido." });
  try {
    const study = await getStudyDetail(pool, parsedId.data);
    if (!study) return res.status(404).json({ ok: false, message: "Estudio no encontrado." });
    return res.json({ ok: true, study });
  } catch (error) { return next(error); }
});

router.patch("/studies/:studyId", requirePermission("studies.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  const parsed = updateStudySchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o datos de actualización inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const entries = Object.entries(parsed.data);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [existing] = await connection.execute("SELECT * FROM localization_studies WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!existing.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Estudio no encontrado." }); }
    if (["REPORTED", "APPROVED"].includes(existing[0].status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No se puede editar un estudio reportado o aprobado. Crea una nueva versión del informe o solicita revisión." }); }
    if (parsed.data.leadSpecialistId != null) {
      const [users] = await connection.execute("SELECT id FROM users WHERE id = ? AND is_active = TRUE FOR UPDATE", [parsed.data.leadSpecialistId]);
      if (!users.length) { await connection.rollback(); return res.status(400).json({ ok: false, message: "El especialista indicado no existe o está inactivo." }); }
    }
    const sqlFields = entries.map(([key]) => fieldMap[key]);
    await connection.execute(
      `UPDATE localization_studies SET ${sqlFields.map((field) => `\`${field}\` = ?`).join(", ")} WHERE id = ?`,
      [...entries.map(([, value]) => normalizeNullable(value)), parsedId.data]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "localization_studies", entityId: parsedId.data,
      action: "UPDATE", oldValues: existing[0], newValues: parsed.data, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Estudio actualizado correctamente." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/studies/:studyId/status", requirePermission("studies.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  const parsed = statusSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado inválido." });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, status FROM localization_studies WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Estudio no encontrado." }); }
    const previous = rows[0].status;
    if (!canTransitionStudy(previous, parsed.data.status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: `Transición no permitida: ${previous} -> ${parsed.data.status}.` }); }
    if (parsed.data.status === "REPORTED") {
      const [reports] = await connection.execute("SELECT id FROM study_reports WHERE study_id = ? AND status IN ('IN_REVIEW','APPROVED') LIMIT 1", [parsedId.data]);
      if (!reports.length) { await connection.rollback(); return res.status(409).json({ ok: false, message: "Para marcar el estudio como reportado debe existir un informe enviado a revisión o aprobado." }); }
    }
    if (parsed.data.status === "APPROVED") {
      const [reports] = await connection.execute("SELECT id FROM study_reports WHERE study_id = ? AND status = 'APPROVED' LIMIT 1", [parsedId.data]);
      if (!reports.length) { await connection.rollback(); return res.status(409).json({ ok: false, message: "Para aprobar el estudio debe existir un informe aprobado." }); }
    }
    await connection.execute("UPDATE localization_studies SET status = ? WHERE id = ?", [parsed.data.status, parsedId.data]);
    await writeAudit(connection, { userId: req.auth.userId, entityName: "localization_studies", entityId: parsedId.data,
      action: "STATUS_UPDATED", oldValues: { status: previous }, newValues: { status: parsed.data.status }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Estado del estudio actualizado.", previousStatus: previous, status: parsed.data.status });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.get("/studies/:studyId/visits", requirePermission("studies.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador inválido." });
  try {
    const [study] = await pool.execute("SELECT id FROM localization_studies WHERE id = ?", [parsedId.data]);
    if (!study.length) return res.status(404).json({ ok: false, message: "Estudio no encontrado." });
    const [rows] = await pool.execute(
      `SELECT v.id, v.study_id AS studyId, v.visit_datetime AS visitDatetime,
              v.visitor_user_id AS visitorUserId, u.full_name AS visitorName,
              v.weather_conditions AS weatherConditions, v.site_access_notes AS siteAccessNotes,
              v.field_notes AS fieldNotes, v.created_at AS createdAt
       FROM study_visits v INNER JOIN users u ON u.id = v.visitor_user_id
       WHERE v.study_id = ? ORDER BY v.visit_datetime DESC`, [parsedId.data]
    );
    return res.json({ ok: true, visits: rows });
  } catch (error) { return next(error); }
});

router.post("/studies/:studyId/visits", requirePermission("studies.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  const parsed = visitSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de visita inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [studies] = await connection.execute("SELECT id, status FROM localization_studies WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!studies.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Estudio no encontrado." }); }
    if (["REPORTED", "APPROVED"].includes(studies[0].status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No se pueden agregar visitas a un estudio reportado o aprobado." }); }
    const visitDatetime = parsed.data.visitDatetime.replace("T", " ").replace(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/, "$1:00");
    const [result] = await connection.execute(
      `INSERT INTO study_visits (study_id, visit_datetime, visitor_user_id, weather_conditions, site_access_notes, field_notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [parsedId.data, visitDatetime, req.auth.userId, normalizeNullable(parsed.data.weatherConditions), normalizeNullable(parsed.data.siteAccessNotes), normalizeNullable(parsed.data.fieldNotes)]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "study_visits", entityId: result.insertId,
      action: "CREATE", newValues: { studyId: parsedId.data, ...parsed.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Visita técnica registrada.", visitId: result.insertId });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.get("/studies/:studyId/points", requirePermission("studies.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador inválido." });
  try {
    const [study] = await pool.execute("SELECT id FROM localization_studies WHERE id = ?", [parsedId.data]);
    if (!study.length) return res.status(404).json({ ok: false, message: "Estudio no encontrado." });
    const [rows] = await pool.execute(
      `SELECT sp.id, sp.study_id AS studyId, sp.point_code AS pointCode,
              sp.latitude, sp.longitude, sp.estimated_depth_m AS estimatedDepthM,
              sp.subsurface_description AS subsurfaceDescription,
              sp.water_potential_notes AS waterPotentialNotes, sp.risk_notes AS riskNotes,
              sp.recommendation, sp.is_recommended AS isRecommended,
              (SELECT COUNT(*) FROM study_images si WHERE si.study_point_id = sp.id) AS imagesCount
       FROM study_points sp WHERE sp.study_id = ? ORDER BY sp.id`, [parsedId.data]
    );
    return res.json({ ok: true, points: rows });
  } catch (error) { return next(error); }
});

router.post("/studies/:studyId/points", requirePermission("studies.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  const parsed = pointSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos del punto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [studies] = await connection.execute("SELECT id, status FROM localization_studies WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!studies.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Estudio no encontrado." }); }
    if (["REPORTED", "APPROVED"].includes(studies[0].status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No se pueden agregar puntos a un estudio reportado o aprobado." }); }
    const [countRows] = await connection.execute("SELECT COUNT(*) AS total FROM study_points WHERE study_id = ?", [parsedId.data]);
    const pointCode = parsed.data.pointCode || nextStudyPointCode(parsedId.data, Number(countRows[0].total) + 1);
    if (parsed.data.isRecommended) await connection.execute("UPDATE study_points SET is_recommended = FALSE WHERE study_id = ?", [parsedId.data]);
    const [result] = await connection.execute(
      `INSERT INTO study_points
       (study_id, point_code, latitude, longitude, estimated_depth_m, subsurface_description,
        water_potential_notes, risk_notes, recommendation, is_recommended)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [parsedId.data, pointCode, parsed.data.latitude ?? null, parsed.data.longitude ?? null,
        parsed.data.estimatedDepthM ?? null, normalizeNullable(parsed.data.subsurfaceDescription),
        normalizeNullable(parsed.data.waterPotentialNotes), normalizeNullable(parsed.data.riskNotes),
        normalizeNullable(parsed.data.recommendation), parsed.data.isRecommended]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "study_points", entityId: result.insertId,
      action: "CREATE", newValues: { ...parsed.data, pointCode, studyId: parsedId.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Punto de estudio registrado.", pointId: result.insertId, pointCode });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (duplicateKey(error)) return res.status(409).json({ ok: false, message: "Ya existe un punto con ese código en este estudio." });
    return next(error);
  } finally { connection?.release(); }
});

router.post("/study-points/:pointId/images", requirePermission("studies.images.upload"), handleImageUpload, async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.pointId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de punto inválido." });
  if (!req.file) return res.status(400).json({ ok: false, message: "Selecciona una imagen en el campo multipart 'image'." });
  if (!isValidImageBuffer(req.file.buffer, req.file.mimetype)) return res.status(400).json({ ok: false, message: "El contenido del archivo no coincide con una imagen JPG o PNG válida." });

  const metadata = z.object({
    deviceModel: optionalText(150),
    capturedAt: dateTimeSchema.nullable().optional(),
    caption: optionalText(255)
  }).strict().safeParse(req.body);
  if (!metadata.success) return res.status(400).json({ ok: false, message: "Metadatos de imagen inválidos.", errors: metadata.error.flatten() });

  let connection;
  let relativePath;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [points] = await connection.execute(
      `SELECT sp.id, sp.study_id AS studyId, s.status
       FROM study_points sp INNER JOIN localization_studies s ON s.id = sp.study_id
       WHERE sp.id = ? FOR UPDATE`, [parsedId.data]
    );
    if (!points.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Punto de estudio no encontrado." }); }
    if (["REPORTED", "APPROVED"].includes(points[0].status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No se pueden agregar imágenes a un estudio reportado o aprobado." }); }

    const extension = req.file.mimetype === "image/jpeg" ? ".jpg" : ".png";
    const safeName = `${randomUUID()}${extension}`;
    const relativeDirectory = path.join("studies", String(points[0].studyId), "points", String(parsedId.data));
    const directory = await ensureStorageDirectory(relativeDirectory);
    relativePath = path.posix.join("studies", String(points[0].studyId), "points", String(parsedId.data), safeName);
    const absolutePath = resolveStoragePath(relativePath);
    await fs.writeFile(absolutePath, req.file.buffer, { flag: "wx", mode: 0o640 });
    const hash = createHash("sha256").update(req.file.buffer).digest("hex");
    const capturedAt = metadata.data.capturedAt ? metadata.data.capturedAt.replace("T", " ").replace(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/, "$1:00") : null;
    const [result] = await connection.execute(
      `INSERT INTO study_images
       (study_point_id, file_name, storage_path, mime_type, file_size_bytes, sha256_hash, device_model, captured_at, caption)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [parsedId.data, path.basename(req.file.originalname).slice(0, 255), relativePath,
        req.file.mimetype, req.file.size, hash, normalizeNullable(metadata.data.deviceModel), capturedAt,
        normalizeNullable(metadata.data.caption)]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "study_images", entityId: result.insertId,
      action: "IMAGE_UPLOADED", newValues: { studyPointId: parsedId.data, fileName: req.file.originalname, mimeType: req.file.mimetype, fileSizeBytes: req.file.size, sha256Hash: hash }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Imagen original almacenada sin modificaciones.", imageId: result.insertId, sha256Hash: hash });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (relativePath) await removeStoredFile(relativePath).catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/study-points/:pointId", requirePermission("studies.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.pointId);
  const parsed = pointUpdateSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos del punto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT sp.*, s.status AS study_status FROM study_points sp
       INNER JOIN localization_studies s ON s.id = sp.study_id
       WHERE sp.id = ? FOR UPDATE`, [parsedId.data]
    );
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Punto de estudio no encontrado." }); }
    if (["REPORTED", "APPROVED"].includes(rows[0].study_status)) { await connection.rollback(); return res.status(409).json({ ok: false, message: "No se puede modificar un punto de un estudio reportado o aprobado." }); }
    const mergedLat = Object.hasOwn(parsed.data, "latitude") ? parsed.data.latitude : rows[0].latitude;
    const mergedLon = Object.hasOwn(parsed.data, "longitude") ? parsed.data.longitude : rows[0].longitude;
    if ((mergedLat == null) !== (mergedLon == null)) { await connection.rollback(); return res.status(400).json({ ok: false, message: "La latitud y longitud deben proporcionarse juntas." }); }
    const entries = Object.entries(parsed.data);
    if (parsed.data.isRecommended === true) await connection.execute("UPDATE study_points SET is_recommended = FALSE WHERE study_id = ?", [rows[0].study_id]);
    await connection.execute(
      `UPDATE study_points SET ${entries.map(([key]) => `\`${pointFieldMap[key]}\` = ?`).join(", ")} WHERE id = ?`,
      [...entries.map(([, value]) => normalizeNullable(value)), parsedId.data]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "study_points", entityId: parsedId.data,
      action: "UPDATE", oldValues: rows[0], newValues: parsed.data, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Punto de estudio actualizado." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.get("/study-images/:imageId/file", requirePermission("studies.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.imageId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de imagen inválido." });
  try {
    const [rows] = await pool.execute("SELECT storage_path, mime_type, file_name FROM study_images WHERE id = ? LIMIT 1", [parsedId.data]);
    if (!rows.length) return res.status(404).json({ ok: false, message: "Imagen no encontrada." });
    const absolutePath = resolveStoragePath(rows[0].storage_path);
    return res.type(rows[0].mime_type || "application/octet-stream").sendFile(absolutePath, { headers: { "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(rows[0].file_name)}` } }, (error) => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) { return next(error); }
});

export default router;
