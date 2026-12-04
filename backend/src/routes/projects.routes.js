import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { PROJECT_TRANSITIONS } from "../utils/project-rules.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(
  (value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)),
  "Fecha inválida; utiliza YYYY-MM-DD."
);
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const optionalPositiveNumber = (max = 9999999999) => z.coerce.number().finite().min(0).max(max).nullable().optional();
const optionalLatitude = z.coerce.number().finite().min(-90).max(90).nullable().optional();
const optionalLongitude = z.coerce.number().finite().min(-180).max(180).nullable().optional();

const projectStatuses = ["LEAD", "PLANNED", "IN_PROGRESS", "ON_HOLD", "TESTING", "COMPLETED", "DELIVERED", "CANCELLED"];
const wellStatuses = ["PLANNED", "DRILLING", "CONSTRUCTION", "CLEANING", "TESTING", "EQUIPPED", "ACTIVE", "INACTIVE", "CLOSED"];

const createProjectSchema = z.object({
  customerId: z.coerce.number().int().positive().safe(),
  name: z.string().trim().min(2).max(180),
  description: optionalText(12000),
  siteAddress: optionalText(255),
  municipality: optionalText(120),
  state: optionalText(120),
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  plannedStartDate: dateSchema.nullable().optional(),
  plannedEndDate: dateSchema.nullable().optional(),
  targetDepthM: optionalPositiveNumber(100000),
  contractedAmount: optionalPositiveNumber(999999999999.99),
  projectManagerId: z.coerce.number().int().positive().safe().nullable().optional()
}).strict().superRefine((value, context) => {
  if ((value.latitude == null) !== (value.longitude == null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["longitude"], message: "Debes proporcionar latitud y longitud juntas." });
  }
  if (value.plannedStartDate && value.plannedEndDate && value.plannedEndDate < value.plannedStartDate) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["plannedEndDate"], message: "La fecha planeada de término no puede ser anterior al inicio." });
  }
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(2).max(180).optional(),
  description: optionalText(12000),
  siteAddress: optionalText(255),
  municipality: optionalText(120),
  state: optionalText(120),
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  plannedStartDate: dateSchema.nullable().optional(),
  actualStartDate: dateSchema.nullable().optional(),
  plannedEndDate: dateSchema.nullable().optional(),
  actualEndDate: dateSchema.nullable().optional(),
  targetDepthM: optionalPositiveNumber(100000),
  contractedAmount: optionalPositiveNumber(999999999999.99),
  projectManagerId: z.coerce.number().int().positive().safe().nullable().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");

const projectStatusSchema = z.object({ status: z.enum(projectStatuses) }).strict();
const wellCreateSchema = z.object({
  wellCode: z.string().trim().min(1).max(50).optional(),
  name: optionalText(150),
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  plannedDepthM: optionalPositiveNumber(100000),
  diameterMm: optionalPositiveNumber(100000),
  technicalNotes: optionalText(12000)
}).strict().superRefine((value, context) => {
  if ((value.latitude == null) !== (value.longitude == null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["longitude"], message: "Debes proporcionar latitud y longitud juntas." });
  }
});
const wellUpdateSchema = z.object({
  name: optionalText(150),
  latitude: optionalLatitude,
  longitude: optionalLongitude,
  plannedDepthM: optionalPositiveNumber(100000),
  actualDepthM: optionalPositiveNumber(100000),
  diameterMm: optionalPositiveNumber(100000),
  staticLevelM: optionalPositiveNumber(100000),
  dynamicLevelM: optionalPositiveNumber(100000),
  technicalNotes: optionalText(12000)
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");
const wellStatusSchema = z.object({ status: z.enum(wellStatuses) }).strict();

const listProjectQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  status: z.enum([...projectStatuses, "ALL"]).default("ALL"),
  customerId: z.coerce.number().int().positive().safe().optional()
});
const listWellQuerySchema = z.object({
  status: z.enum([...wellStatuses, "ALL"]).default("ALL")
});

const projectFieldMap = {
  name: "name",
  description: "description",
  siteAddress: "site_address",
  municipality: "municipality",
  state: "state",
  latitude: "latitude",
  longitude: "longitude",
  plannedStartDate: "planned_start_date",
  actualStartDate: "actual_start_date",
  plannedEndDate: "planned_end_date",
  actualEndDate: "actual_end_date",
  targetDepthM: "target_depth_m",
  contractedAmount: "contracted_amount",
  projectManagerId: "project_manager_id"
};
const wellFieldMap = {
  name: "name",
  latitude: "latitude",
  longitude: "longitude",
  plannedDepthM: "planned_depth_m",
  actualDepthM: "actual_depth_m",
  diameterMm: "diameter_mm",
  staticLevelM: "static_level_m",
  dynamicLevelM: "dynamic_level_m",
  technicalNotes: "technical_notes"
};

function todayMexico() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
}
function currentYearMexico() {
  return new Intl.DateTimeFormat("en", { timeZone: "America/Mexico_City", year: "numeric" }).format(new Date());
}
function isDuplicateKey(error) { return error?.code === "ER_DUP_ENTRY"; }
function normalizeNullable(value) { return value == null || value === "" ? null : value; }

async function ensureActiveCustomer(executor, customerId) {
  const [rows] = await executor.execute(
    "SELECT id FROM customers WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE",
    [customerId]
  );
  return rows.length > 0;
}

async function ensureActiveManager(executor, userId) {
  if (userId == null) return true;
  const [rows] = await executor.execute(
    `SELECT u.id FROM users u INNER JOIN roles r ON r.id = u.role_id
     WHERE u.id = ? AND u.is_active = TRUE AND r.is_active = TRUE LIMIT 1 FOR UPDATE`,
    [userId]
  );
  return rows.length > 0;
}

async function getProjectDetail(executor, projectId) {
  const [projectRows] = await executor.execute(
    `SELECT p.id, p.project_code AS projectCode, p.customer_id AS customerId,
            c.business_name AS customerName, p.quotation_id AS quotationId,
            q.quotation_number AS quotationNumber, p.name, p.description,
            p.site_address AS siteAddress, p.municipality, p.state,
            p.latitude, p.longitude, p.planned_start_date AS plannedStartDate,
            p.actual_start_date AS actualStartDate, p.planned_end_date AS plannedEndDate,
            p.actual_end_date AS actualEndDate, p.target_depth_m AS targetDepthM,
            p.contracted_amount AS contractedAmount, p.status,
            p.project_manager_id AS projectManagerId, u.full_name AS projectManagerName,
            p.created_at AS createdAt, p.updated_at AS updatedAt
     FROM projects p
     INNER JOIN customers c ON c.id = p.customer_id
     LEFT JOIN quotations q ON q.id = p.quotation_id
     LEFT JOIN users u ON u.id = p.project_manager_id
     WHERE p.id = ? LIMIT 1`, [projectId]
  );
  if (!projectRows.length) return null;

  const [wells] = await executor.execute(
    `SELECT id, project_id AS projectId, well_code AS wellCode, name,
            latitude, longitude, planned_depth_m AS plannedDepthM,
            actual_depth_m AS actualDepthM, diameter_mm AS diameterMm,
            static_level_m AS staticLevelM, dynamic_level_m AS dynamicLevelM,
            status, technical_notes AS technicalNotes, created_at AS createdAt,
            updated_at AS updatedAt
     FROM wells WHERE project_id = ? ORDER BY id`, [projectId]
  );
  const [contracts] = await executor.execute(
    `SELECT id, project_id AS projectId, contract_number AS contractNumber,
            signed_date AS signedDate, contract_amount AS contractAmount,
            payment_terms AS paymentTerms, document_path AS documentPath,
            status, created_at AS createdAt, updated_at AS updatedAt
     FROM project_contracts WHERE project_id = ? ORDER BY id DESC`, [projectId]
  );
  const [workOrders] = await executor.execute(
    `SELECT wo.id, wo.work_order_number AS workOrderNumber, wo.project_id AS projectId,
            wo.well_id AS wellId, wo.service_id AS serviceId, sc.name AS serviceName,
            wo.quotation_item_id AS quotationItemId, wo.title, wo.status,
            wo.planned_start AS plannedStart, wo.actual_start AS actualStart,
            wo.planned_end AS plannedEnd, wo.actual_end AS actualEnd,
            wo.assigned_user_id AS assignedUserId, wo.notes,
            wo.created_at AS createdAt
     FROM work_orders wo INNER JOIN service_catalog sc ON sc.id = wo.service_id
     WHERE wo.project_id = ? ORDER BY wo.id`, [projectId]
  );
  const [studyRows] = await executor.execute(
    `SELECT id, study_code AS studyCode, site_name AS siteName, study_date AS studyDate,
            status FROM localization_studies WHERE project_id = ? ORDER BY study_date DESC, id DESC`, [projectId]
  );
  return { ...projectRows[0], wells, contracts, workOrders, localizationStudies: studyRows };
}

// Listado de proyectos con filtros y paginación.
router.get("/", requirePermission("projects.read"), async (req, res, next) => {
  const parsed = listProjectQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Parámetros de búsqueda inválidos.", errors: parsed.error.flatten() });
  const { page, pageSize, q, status, customerId } = parsed.data;
  const conditions = [];
  const params = [];
  if (status !== "ALL") { conditions.push("p.status = ?"); params.push(status); }
  if (customerId) { conditions.push("p.customer_id = ?"); params.push(customerId); }
  if (q) {
    const term = `%${q}%`;
    conditions.push("(p.project_code LIKE ? OR p.name LIKE ? OR c.business_name LIKE ? OR p.municipality LIKE ?)");
    params.push(term, term, term, term);
  }
  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const offset = (page - 1) * pageSize;
  try {
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM projects p INNER JOIN customers c ON c.id = p.customer_id ${whereSql}`,
      params
    );
    const [projects] = await pool.execute(
      `SELECT p.id, p.project_code AS projectCode, p.customer_id AS customerId,
              c.business_name AS customerName, p.name, p.municipality, p.state,
              p.planned_start_date AS plannedStartDate, p.planned_end_date AS plannedEndDate,
              p.target_depth_m AS targetDepthM, p.contracted_amount AS contractedAmount,
              p.status, p.created_at AS createdAt,
              (SELECT COUNT(*) FROM wells w WHERE w.project_id = p.id) AS wellsCount,
              (SELECT COUNT(*) FROM work_orders wo WHERE wo.project_id = p.id) AS workOrdersCount
       FROM projects p INNER JOIN customers c ON c.id = p.customer_id
       ${whereSql}
       ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const total = Number(countRows[0]?.total || 0);
    return res.json({ ok: true, projects, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

// Convertir una cotización aceptada en proyecto, contrato borrador y órdenes de trabajo.
router.post(
  "/from-quotation/:quotationId",
  requirePermission("projects.create"),
  requirePermission("quotations.approve"),
  async (req, res, next) => {
    const parsedQuotationId = idSchema.safeParse(req.params.quotationId);
    const bodySchema = z.object({
      name: z.string().trim().min(2).max(180),
      description: optionalText(12000),
      siteAddress: optionalText(255),
      municipality: optionalText(120),
      state: optionalText(120),
      latitude: optionalLatitude,
      longitude: optionalLongitude,
      plannedStartDate: dateSchema.nullable().optional(),
      plannedEndDate: dateSchema.nullable().optional(),
      targetDepthM: optionalPositiveNumber(100000),
      projectManagerId: z.coerce.number().int().positive().safe().nullable().optional()
    }).strict().superRefine((value, context) => {
      if ((value.latitude == null) !== (value.longitude == null)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["longitude"], message: "Debes proporcionar latitud y longitud juntas." });
      }
      if (value.plannedStartDate && value.plannedEndDate && value.plannedEndDate < value.plannedStartDate) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["plannedEndDate"], message: "La fecha planeada de término no puede ser anterior al inicio." });
      }
    });
    const parsedBody = bodySchema.safeParse(req.body);
    if (!parsedQuotationId.success || !parsedBody.success) {
      return res.status(400).json({ ok: false, message: "Identificador o datos del proyecto inválidos.", errors: parsedBody.success ? undefined : parsedBody.error.flatten() });
    }

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [quotationRows] = await connection.execute(
        `SELECT id, quotation_number, customer_id, status, total_amount, terms
         FROM quotations WHERE id = ? LIMIT 1 FOR UPDATE`, [parsedQuotationId.data]
      );
      if (!quotationRows.length) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Cotización no encontrada." });
      }
      const quotation = quotationRows[0];
      if (!(await ensureActiveCustomer(connection, quotation.customer_id))) {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "El cliente de la cotización ya no está activo; reactiva o valida el expediente antes de convertirla." });
      }
      if (quotation.status !== "ACCEPTED") {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: `Solo se pueden convertir cotizaciones ACCEPTED. Estado actual: ${quotation.status}.` });
      }
      const [existingProjects] = await connection.execute(
        "SELECT id, project_code FROM projects WHERE quotation_id = ? LIMIT 1 FOR UPDATE", [quotation.id]
      );
      if (existingProjects.length) {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "La cotización ya fue convertida en proyecto.", projectId: existingProjects[0].id, projectCode: existingProjects[0].project_code });
      }
      if (!(await ensureActiveManager(connection, parsedBody.data.projectManagerId ?? null))) {
        await connection.rollback();
        return res.status(400).json({ ok: false, message: "El responsable asignado no existe o está inactivo." });
      }
      const year = currentYearMexico();
      const temporaryCode = `TMP-${randomUUID()}`;
      const d = parsedBody.data;
      const [projectResult] = await connection.execute(
        `INSERT INTO projects
          (project_code, customer_id, quotation_id, name, description, site_address,
           municipality, state, latitude, longitude, planned_start_date, planned_end_date,
           target_depth_m, contracted_amount, status, project_manager_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLANNED', ?)`,
        [temporaryCode, quotation.customer_id, quotation.id, d.name, normalizeNullable(d.description),
          normalizeNullable(d.siteAddress), normalizeNullable(d.municipality), normalizeNullable(d.state),
          d.latitude ?? null, d.longitude ?? null, d.plannedStartDate ?? null, d.plannedEndDate ?? null,
          d.targetDepthM ?? null, quotation.total_amount, d.projectManagerId ?? null]
      );
      const projectId = projectResult.insertId;
      const projectCode = `PRJ-${year}-${String(projectId).padStart(6, "0")}`;
      await connection.execute("UPDATE projects SET project_code = ? WHERE id = ?", [projectCode, projectId]);

      const contractNumber = `CON-${year}-${String(projectId).padStart(6, "0")}`;
      await connection.execute(
        `INSERT INTO project_contracts
          (project_id, contract_number, contract_amount, payment_terms, status)
         VALUES (?, ?, ?, ?, 'DRAFT')`,
        [projectId, contractNumber, quotation.total_amount, quotation.terms]
      );

      const [quotationItems] = await connection.execute(
        `SELECT id, service_id, description FROM quotation_items
         WHERE quotation_id = ? ORDER BY sort_order, id`, [quotation.id]
      );
      const createdWorkOrders = [];
      for (const item of quotationItems) {
        if (!item.service_id) continue;
        const temporaryOrderNumber = `TMP-${randomUUID()}`;
        const [workOrderResult] = await connection.execute(
          `INSERT INTO work_orders
            (project_id, service_id, quotation_item_id, work_order_number, title, status, assigned_user_id, notes)
           VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
          [projectId, item.service_id, item.id, temporaryOrderNumber, String(item.description).slice(0, 180), d.projectManagerId ?? null, String(item.description).length > 180 ? item.description : null]
        );
        const workOrderNumber = `OT-${year}-${String(workOrderResult.insertId).padStart(6, "0")}`;
        await connection.execute("UPDATE work_orders SET work_order_number = ? WHERE id = ?", [workOrderNumber, workOrderResult.insertId]);
        createdWorkOrders.push({ id: workOrderResult.insertId, workOrderNumber, quotationItemId: item.id, title: item.description });
      }

      await connection.execute("UPDATE quotations SET status = 'CONVERTED' WHERE id = ?", [quotation.id]);
      await writeAudit(connection, {
        userId: req.auth.userId, entityName: "projects", entityId: projectId,
        action: "CREATED_FROM_QUOTATION",
        newValues: { projectCode, quotationId: quotation.id, quotationNumber: quotation.quotation_number, customerId: quotation.customer_id, workOrdersCount: createdWorkOrders.length },
        ipAddress: req.ip
      });
      await writeAudit(connection, {
        userId: req.auth.userId, entityName: "quotations", entityId: quotation.id,
        action: "CONVERTED_TO_PROJECT", oldValues: { status: "ACCEPTED" },
        newValues: { status: "CONVERTED", projectId, projectCode }, ipAddress: req.ip
      });
      await connection.commit();
      return res.status(201).json({
        ok: true, message: "Cotización convertida en proyecto correctamente.",
        projectId, projectCode, contractNumber, status: "PLANNED",
        createdWorkOrders, skippedQuotationItems: quotationItems.filter((item) => !item.service_id).map((item) => ({ quotationItemId: item.id, description: item.description }))
      });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      if (isDuplicateKey(error)) return res.status(409).json({ ok: false, message: "Se detectó un folio duplicado. Vuelve a intentar la operación." });
      return next(error);
    } finally { connection?.release(); }
  }
);

// Crear un proyecto sin cotización vinculada (por ejemplo, un servicio contratado directamente).
router.post("/", requirePermission("projects.create"), async (req, res, next) => {
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de proyecto inválidos.", errors: parsed.error.flatten() });
  const data = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    if (!(await ensureActiveCustomer(connection, data.customerId))) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "El cliente no existe o está inactivo." });
    }
    if (!(await ensureActiveManager(connection, data.projectManagerId ?? null))) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "El responsable asignado no existe o está inactivo." });
    }
    const temporaryCode = `TMP-${randomUUID()}`;
    const [result] = await connection.execute(
      `INSERT INTO projects
        (project_code, customer_id, name, description, site_address, municipality, state,
         latitude, longitude, planned_start_date, planned_end_date, target_depth_m,
         contracted_amount, status, project_manager_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLANNED', ?)`,
      [temporaryCode, data.customerId, data.name, normalizeNullable(data.description),
        normalizeNullable(data.siteAddress), normalizeNullable(data.municipality), normalizeNullable(data.state),
        data.latitude ?? null, data.longitude ?? null, data.plannedStartDate ?? null,
        data.plannedEndDate ?? null, data.targetDepthM ?? null, data.contractedAmount ?? null,
        data.projectManagerId ?? null]
    );
    const projectCode = `PRJ-${currentYearMexico()}-${String(result.insertId).padStart(6, "0")}`;
    await connection.execute("UPDATE projects SET project_code = ? WHERE id = ?", [projectCode, result.insertId]);
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "projects", entityId: result.insertId,
      action: "CREATE", newValues: { ...data, projectCode, status: "PLANNED" }, ipAddress: req.ip
    });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Proyecto registrado correctamente.", projectId: result.insertId, projectCode, status: "PLANNED" });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (isDuplicateKey(error)) return res.status(409).json({ ok: false, message: "No fue posible asignar el folio del proyecto. Intenta nuevamente." });
    return next(error);
  } finally { connection?.release(); }
});

router.get("/:projectId/wells", requirePermission("projects.read"), async (req, res, next) => {
  const parsedProjectId = idSchema.safeParse(req.params.projectId);
  const parsedQuery = listWellQuerySchema.safeParse(req.query);
  if (!parsedProjectId.success || !parsedQuery.success) return res.status(400).json({ ok: false, message: "Identificador o filtros inválidos." });
  try {
    const [projects] = await pool.execute("SELECT id FROM projects WHERE id = ? LIMIT 1", [parsedProjectId.data]);
    if (!projects.length) return res.status(404).json({ ok: false, message: "Proyecto no encontrado." });
    const params = [parsedProjectId.data];
    const statusSql = parsedQuery.data.status === "ALL" ? "" : " AND status = ?";
    if (parsedQuery.data.status !== "ALL") params.push(parsedQuery.data.status);
    const [wells] = await pool.execute(
      `SELECT id, project_id AS projectId, well_code AS wellCode, name, latitude, longitude,
              planned_depth_m AS plannedDepthM, actual_depth_m AS actualDepthM,
              diameter_mm AS diameterMm, static_level_m AS staticLevelM,
              dynamic_level_m AS dynamicLevelM, status,
              technical_notes AS technicalNotes, created_at AS createdAt, updated_at AS updatedAt
       FROM wells WHERE project_id = ?${statusSql} ORDER BY id`, params
    );
    return res.json({ ok: true, projectId: parsedProjectId.data, wells, total: wells.length });
  } catch (error) { return next(error); }
});

router.post("/:projectId/wells", requirePermission("projects.create"), async (req, res, next) => {
  const parsedProjectId = idSchema.safeParse(req.params.projectId);
  const parsed = wellCreateSchema.safeParse(req.body);
  if (!parsedProjectId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o datos del pozo inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [projectRows] = await connection.execute(
      "SELECT id, status FROM projects WHERE id = ? LIMIT 1 FOR UPDATE", [parsedProjectId.data]
    );
    if (!projectRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    if (["DELIVERED", "CANCELLED"].includes(projectRows[0].status)) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: "No se pueden agregar pozos a un proyecto entregado o cancelado." });
    }
    const data = parsed.data;
    let wellCode = data.wellCode;
    if (!wellCode) {
      const [countRows] = await connection.execute("SELECT COUNT(*) AS total FROM wells WHERE project_id = ?", [parsedProjectId.data]);
      wellCode = `POZO-${String(Number(countRows[0].total) + 1).padStart(2, "0")}`;
    }
    const [result] = await connection.execute(
      `INSERT INTO wells
        (project_id, well_code, name, latitude, longitude, planned_depth_m, diameter_mm, status, technical_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PLANNED', ?)`,
      [parsedProjectId.data, wellCode, normalizeNullable(data.name), data.latitude ?? null,
        data.longitude ?? null, data.plannedDepthM ?? null, data.diameterMm ?? null,
        data.technicalNotes ?? null]
    );
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "wells", entityId: result.insertId,
      action: "CREATE", newValues: { ...data, projectId: parsedProjectId.data, wellCode, status: "PLANNED" }, ipAddress: req.ip
    });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Pozo registrado correctamente.", wellId: result.insertId, wellCode, status: "PLANNED" });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (isDuplicateKey(error)) return res.status(409).json({ ok: false, message: "Ya existe un pozo con ese código dentro del proyecto." });
    return next(error);
  } finally { connection?.release(); }
});

// Actualizar estado de un pozo
router.patch(
  "/:projectId/wells/:wellId/status",
  requirePermission("projects.update"),
  async (req, res, next) => {
    const projectId = idSchema.safeParse(req.params.projectId);
    const wellId = idSchema.safeParse(req.params.wellId);
    const parsed = wellStatusSchema.safeParse(req.body);

    if (!projectId.success || !wellId.success || !parsed.success) {
      return res.status(400).json({
        ok: false,
        message: "Identificador o estado de pozo inválido."
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [projects] = await connection.execute(
        "SELECT id, status FROM projects WHERE id = ? LIMIT 1 FOR UPDATE",
        [projectId.data]
      );

      if (!projects.length) {
        await connection.rollback();
        return res.status(404).json({
          ok: false,
          message: "Proyecto no encontrado."
        });
      }

      const [wells] = await connection.execute(
        `SELECT id, status FROM wells
         WHERE id = ? AND project_id = ?
         LIMIT 1 FOR UPDATE`,
        [wellId.data, projectId.data]
      );

      if (!wells.length) {
        await connection.rollback();
        return res.status(404).json({
          ok: false,
          message: "Pozo no encontrado en el proyecto."
        });
      }

      const currentStatus = wells[0].status;
      const nextStatus = parsed.data.status;

      // Primera transición habilitada para el flujo de perforación.
      if (currentStatus !== "PLANNED" || nextStatus !== "DRILLING") {
        await connection.rollback();
        return res.status(409).json({
          ok: false,
          message: `Transición de pozo no permitida: ${currentStatus} -> ${nextStatus}.`
        });
      }

      if (projects[0].status !== "IN_PROGRESS") {
        await connection.rollback();
        return res.status(409).json({
          ok: false,
          message: "El proyecto debe estar IN_PROGRESS para iniciar la perforación."
        });
      }

      await connection.execute(
        "UPDATE wells SET status = ? WHERE id = ? AND project_id = ?",
        [nextStatus, wellId.data, projectId.data]
      );

      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "wells",
        entityId: wellId.data,
        action: "STATUS_CHANGED",
        oldValues: { status: currentStatus },
        newValues: {
          status: nextStatus,
          projectId: projectId.data
        },
        ipAddress: req.ip
      });

      await connection.commit();

      return res.json({
        ok: true,
        message: "Estado del pozo actualizado.",
        projectId: projectId.data,
        wellId: wellId.data,
        status: nextStatus
      });

    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

router.get("/:id", requirePermission("projects.read"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de proyecto inválido." });
  try {
    const project = await getProjectDetail(pool, parsedId.data);
    if (!project) return res.status(404).json({ ok: false, message: "Proyecto no encontrado." });
    return res.json({ ok: true, project });
  } catch (error) { return next(error); }
});

router.patch("/:id", requirePermission("projects.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = updateProjectSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o datos de actualización inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const entries = Object.entries(parsed.data);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [oldRows] = await connection.execute("SELECT * FROM projects WHERE id = ? FOR UPDATE", [parsedId.data]);
    if (!oldRows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    const oldProject = oldRows[0];
    const mergedLatitude = Object.hasOwn(parsed.data, "latitude") ? parsed.data.latitude : oldProject.latitude;
    const mergedLongitude = Object.hasOwn(parsed.data, "longitude") ? parsed.data.longitude : oldProject.longitude;
    if ((mergedLatitude == null) !== (mergedLongitude == null)) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "La ubicación requiere latitud y longitud." });
    }
    const mergedPlannedStart = Object.hasOwn(parsed.data, "plannedStartDate") ? parsed.data.plannedStartDate : oldProject.planned_start_date && String(oldProject.planned_start_date).slice(0, 10);
    const mergedPlannedEnd = Object.hasOwn(parsed.data, "plannedEndDate") ? parsed.data.plannedEndDate : oldProject.planned_end_date && String(oldProject.planned_end_date).slice(0, 10);
    if (mergedPlannedStart && mergedPlannedEnd && mergedPlannedEnd < mergedPlannedStart) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "La fecha planeada de término no puede ser anterior al inicio." });
    }
    if (Object.hasOwn(parsed.data, "projectManagerId") && !(await ensureActiveManager(connection, parsed.data.projectManagerId))) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "El responsable asignado no existe o está inactivo." });
    }
    const fields = entries.map(([key]) => projectFieldMap[key]);
    const values = entries.map(([, value]) => normalizeNullable(value));
    await connection.execute(
      `UPDATE projects SET ${fields.map((field) => `\`${field}\` = ?`).join(", ")} WHERE id = ?`,
      [...values, parsedId.data]
    );
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "projects", entityId: parsedId.data,
      action: "UPDATE", oldValues: Object.fromEntries(entries.map(([key]) => [key, oldProject[projectFieldMap[key]]])),
      newValues: parsed.data, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Proyecto actualizado correctamente.", projectId: parsedId.data });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.patch("/:id/status", requirePermission("projects.update"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  const parsed = projectStatusSchema.safeParse(req.body);
  if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado de proyecto inválido." });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT id, status FROM projects WHERE id = ? LIMIT 1 FOR UPDATE", [parsedId.data]);
    if (!rows.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Proyecto no encontrado." }); }
    const current = rows[0].status;
    const nextStatus = parsed.data.status;
    if (!(PROJECT_TRANSITIONS[current] || []).includes(nextStatus)) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: `Transición de proyecto no permitida: ${current} → ${nextStatus}.` });
    }
    if (nextStatus === "IN_PROGRESS") {
      await connection.execute("UPDATE projects SET status = ?, actual_start_date = COALESCE(actual_start_date, CURDATE()) WHERE id = ?", [nextStatus, parsedId.data]);
    } else if (["COMPLETED", "DELIVERED"].includes(nextStatus)) {
      await connection.execute("UPDATE projects SET status = ?, actual_end_date = COALESCE(actual_end_date, CURDATE()) WHERE id = ?", [nextStatus, parsedId.data]);
    } else {
      await connection.execute("UPDATE projects SET status = ? WHERE id = ?", [nextStatus, parsedId.data]);
    }
    await writeAudit(connection, {
      userId: req.auth.userId, entityName: "projects", entityId: parsedId.data,
      action: "STATUS_CHANGED", oldValues: { status: current }, newValues: { status: nextStatus }, ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Estado del proyecto actualizado.", projectId: parsedId.data, status: nextStatus });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

export default router;
