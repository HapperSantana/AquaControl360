import { Router } from "express";
import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { canTransitionReport, REPORT_STATUSES } from "../utils/study-rules.js";
import { generateStudyReportPdf } from "../utils/study-report-pdf.js";
import { resolveStoragePath } from "../utils/file-storage.js";

const router = Router();
router.use(authenticate);
const idSchema = z.coerce.number().int().positive().safe();
const textField = (max) => z.string().trim().max(max).nullable().optional();

const createReportSchema = z.object({
  templateVersion: z.string().trim().min(1).max(30).default("1.0"),
  objectiveText: textField(12000),
  methodologyText: textField(12000),
  interpretationText: textField(50000),
  findingsText: textField(50000),
  recommendationsText: textField(50000),
  conclusionText: textField(30000)
}).strict();

const updateReportSchema = z.object({
  objectiveText: textField(12000),
  methodologyText: textField(12000),
  interpretationText: textField(50000),
  findingsText: textField(50000),
  recommendationsText: textField(50000),
  conclusionText: textField(30000)
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");

const statusSchema = z.object({ status: z.enum(REPORT_STATUSES) }).strict();
const reportFieldMap = {
  objectiveText: "objective_text",
  methodologyText: "methodology_text",
  interpretationText: "interpretation_text",
  findingsText: "findings_text",
  recommendationsText: "recommendations_text",
  conclusionText: "conclusion_text"
};

function normalizeNullable(value) { return value == null || value === "" ? null : value; }

async function getReportDetail(executor, reportId) {
  const [rows] = await executor.execute(
    `SELECT sr.id, sr.study_id AS studyId, sr.version_number AS versionNumber,
            sr.template_version AS templateVersion, sr.objective_text AS objectiveText,
            sr.methodology_text AS methodologyText, sr.interpretation_text AS interpretationText,
            sr.findings_text AS findingsText, sr.recommendations_text AS recommendationsText,
            sr.conclusion_text AS conclusionText, sr.pdf_path AS pdfPath, sr.status,
            sr.prepared_by AS preparedBy, pu.full_name AS preparedByName,
            sr.approved_by AS approvedBy, au.full_name AS approvedByName,
            sr.approved_at AS approvedAt, sr.created_at AS createdAt, sr.updated_at AS updatedAt
     FROM study_reports sr
     INNER JOIN users pu ON pu.id = sr.prepared_by
     LEFT JOIN users au ON au.id = sr.approved_by
     WHERE sr.id = ? LIMIT 1`, [reportId]
  );
  return rows[0] || null;
}

router.get("/studies/:studyId/reports", requirePermission("studies.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de estudio inválido." });
  try {
    const [study] = await pool.execute("SELECT id FROM localization_studies WHERE id = ?", [parsedId.data]);
    if (!study.length) return res.status(404).json({ ok: false, message: "Estudio no encontrado." });
    const [reports] = await pool.execute(
      `SELECT sr.id, sr.study_id AS studyId, sr.version_number AS versionNumber,
              sr.template_version AS templateVersion, sr.status, sr.prepared_by AS preparedBy,
              pu.full_name AS preparedByName, sr.approved_by AS approvedBy,
              au.full_name AS approvedByName, sr.approved_at AS approvedAt,
              sr.pdf_path AS pdfPath, sr.created_at AS createdAt, sr.updated_at AS updatedAt
       FROM study_reports sr INNER JOIN users pu ON pu.id = sr.prepared_by
       LEFT JOIN users au ON au.id = sr.approved_by
       WHERE sr.study_id = ? ORDER BY sr.version_number DESC`, [parsedId.data]
    );
    return res.json({ ok: true, reports });
  } catch (error) { return next(error); }
});

router.post("/studies/:studyId/reports", requirePermission("studies.reports.manage"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.studyId);
  const parsed = createReportSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos del informe inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [studies] = await connection.execute("SELECT id, status FROM localization_studies WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!studies.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Estudio no encontrado." }); }
    if (studies[0].status === "APPROVED") { await connection.rollback(); return res.status(409).json({ ok: false, message: "El estudio está aprobado. No se pueden crear versiones adicionales desde este flujo." }); }
    const [versions] = await connection.execute("SELECT COALESCE(MAX(version_number), 0) + 1 AS nextVersion FROM study_reports WHERE study_id = ?", [parsedId.data]);
    const versionNumber = Number(versions[0].nextVersion);
    const [result] = await connection.execute(
      `INSERT INTO study_reports
       (study_id, version_number, template_version, objective_text, methodology_text,
        interpretation_text, findings_text, recommendations_text, conclusion_text,
        status, prepared_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?)`,
      [parsedId.data, versionNumber, parsed.data.templateVersion,
        normalizeNullable(parsed.data.objectiveText), normalizeNullable(parsed.data.methodologyText),
        normalizeNullable(parsed.data.interpretationText), normalizeNullable(parsed.data.findingsText),
        normalizeNullable(parsed.data.recommendationsText), normalizeNullable(parsed.data.conclusionText), req.auth.userId]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "study_reports", entityId: result.insertId,
      action: "CREATE", newValues: { studyId: parsedId.data, versionNumber, ...parsed.data }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Borrador de informe creado.", reportId: result.insertId, versionNumber, status: "DRAFT" });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error?.code === "ER_DUP_ENTRY") return res.status(409).json({ ok: false, message: "La versión del informe ya existe. Intenta nuevamente." });
    return next(error);
  } finally { connection?.release(); }
});

router.get("/study-reports/:reportId", requirePermission("studies.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.reportId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de informe inválido." });
  try {
    const report = await getReportDetail(pool, parsedId.data);
    if (!report) return res.status(404).json({ ok: false, message: "Informe no encontrado." });
    return res.json({ ok: true, report });
  } catch (error) { return next(error); }
});

router.patch("/study-reports/:reportId", requirePermission("studies.reports.manage"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.reportId);
  const parsed = updateReportSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de actualización inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const entries = Object.entries(parsed.data);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT * FROM study_reports WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Informe no encontrado." }); }
    if (rows[0].status !== "DRAFT") { await connection.rollback(); return res.status(409).json({ ok: false, message: "Solo se pueden editar informes en estado DRAFT. Crea una nueva versión si necesitas cambios." }); }
    await connection.execute(
      `UPDATE study_reports SET ${entries.map(([key]) => `\`${reportFieldMap[key]}\` = ?`).join(", ")}, pdf_path = NULL WHERE id = ?`,
      [...entries.map(([, value]) => normalizeNullable(value)), parsedId.data]
    );
    await writeAudit(connection, { userId: req.auth.userId, entityName: "study_reports", entityId: parsedId.data,
      action: "UPDATE", oldValues: rows[0], newValues: parsed.data, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Borrador de informe actualizado." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/study-reports/:reportId/status", async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.reportId);
  const parsed = statusSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado inválido." });
  if (parsed.data.status === "APPROVED") {
    if (!req.auth.permissions.includes("studies.reports.approve")) return res.status(403).json({ ok: false, message: "No tienes permiso para aprobar informes.", requiredPermission: "studies.reports.approve" });
  } else if (!req.auth.permissions.includes("studies.reports.manage")) {
    return res.status(403).json({ ok: false, message: "No tienes permiso para administrar informes.", requiredPermission: "studies.reports.manage" });
  }
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT * FROM study_reports WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Informe no encontrado." }); }
    const previous = rows[0].status;
    const next = parsed.data.status;
    if (!canTransitionReport(previous, next)) { await connection.rollback(); return res.status(409).json({ ok: false, message: `Transición no permitida: ${previous} -> ${next}.` }); }
    if (next === "IN_REVIEW") {
      const required = ["objective_text", "methodology_text", "interpretation_text", "recommendations_text", "conclusion_text"];
      const missing = required.filter((field) => !String(rows[0][field] || "").trim());
      if (missing.length) { await connection.rollback(); return res.status(409).json({ ok: false, message: "Completa objetivo, metodología, interpretación, recomendaciones y conclusión antes de enviar a revisión.", missingFields: missing }); }
    }
    if (next === "APPROVED") {
      await connection.execute("UPDATE study_reports SET status = ?, approved_by = ?, approved_at = CURRENT_TIMESTAMP, pdf_path = NULL WHERE id = ?", [next, req.auth.userId, parsedId.data]);
    } else {
      await connection.execute("UPDATE study_reports SET status = ?, approved_by = NULL, approved_at = NULL, pdf_path = NULL WHERE id = ?", [next, parsedId.data]);
    }
    await writeAudit(connection, { userId: req.auth.userId, entityName: "study_reports", entityId: parsedId.data,
      action: "STATUS_UPDATED", oldValues: { status: previous }, newValues: { status: next }, ipAddress: req.ip });
    await connection.commit();
    return res.json({ ok: true, message: "Estado del informe actualizado.", previousStatus: previous, status: next });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.post("/study-reports/:reportId/generate-pdf", requirePermission("studies.reports.manage"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.reportId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de informe inválido." });
  try {
    const report = await getReportDetail(pool, parsedId.data);
    if (!report) return res.status(404).json({ ok: false, message: "Informe no encontrado." });
    const [studyRows] = await pool.execute(
      `SELECT s.id, s.study_code AS studyCode, s.customer_id AS customerId,
              c.business_name AS customerName, s.site_name AS siteName,
              s.site_address AS siteAddress, s.municipality, s.state,
              s.study_date AS studyDate, u.full_name AS specialistName
       FROM localization_studies s INNER JOIN customers c ON c.id = s.customer_id
       LEFT JOIN users u ON u.id = s.lead_specialist_id
       WHERE s.id = ? LIMIT 1`, [report.studyId]
    );
    if (!studyRows.length) return res.status(404).json({ ok: false, message: "Estudio asociado no encontrado." });
    const [points] = await pool.execute(
      `SELECT id, point_code AS pointCode, latitude, longitude,
              estimated_depth_m AS estimatedDepthM,
              subsurface_description AS subsurfaceDescription,
              water_potential_notes AS waterPotentialNotes, risk_notes AS riskNotes,
              recommendation, is_recommended AS isRecommended
       FROM study_points WHERE study_id = ? ORDER BY id`, [report.studyId]
    );
    const [images] = await pool.execute(
      `SELECT si.id, si.study_point_id AS studyPointId, sp.point_code AS pointCode,
              si.file_name AS fileName, si.storage_path AS storagePath,
              si.mime_type AS mimeType, si.caption
       FROM study_images si INNER JOIN study_points sp ON sp.id = si.study_point_id
       WHERE sp.study_id = ? ORDER BY si.created_at, si.id`, [report.studyId]
    );
    const outputRelativePath = path.posix.join("reports", "studies", String(report.studyId), String(report.id), `version-${report.versionNumber}.pdf`);
    await generateStudyReportPdf({ report, study: { ...studyRows[0], specialistName: studyRows[0].specialistName, customerName: studyRows[0].customerName }, points, images, outputRelativePath });
    await pool.execute("UPDATE study_reports SET pdf_path = ? WHERE id = ?", [outputRelativePath, parsedId.data]);
    await writeAudit(pool, { userId: req.auth.userId, entityName: "study_reports", entityId: parsedId.data,
      action: "PDF_GENERATED", newValues: { pdfPath: outputRelativePath, status: report.status }, ipAddress: req.ip });
    return res.json({ ok: true, message: "PDF del informe generado.", reportId: report.id, versionNumber: report.versionNumber, status: report.status, downloadUrl: `/api/study-reports/${report.id}/pdf` });
  } catch (error) { return next(error); }
});

router.get("/study-reports/:reportId/pdf", requirePermission("studies.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.reportId);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de informe inválido." });
  try {
    const [rows] = await pool.execute("SELECT pdf_path, status FROM study_reports WHERE id = ? LIMIT 1", [parsedId.data]);
    if (!rows.length) return res.status(404).json({ ok: false, message: "Informe no encontrado." });
    if (!rows[0].pdf_path) return res.status(404).json({ ok: false, message: "El PDF todavía no ha sido generado." });
    const absolutePath = resolveStoragePath(rows[0].pdf_path);
    await fs.access(absolutePath);
    return res.download(absolutePath, `SOIL-MEX-Informe-${parsedId.data}.pdf`, (error) => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) {
    if (error.code === "ENOENT") return res.status(404).json({ ok: false, message: "El archivo PDF no está disponible en el almacenamiento." });
    return next(error);
  }
});

export default router;
