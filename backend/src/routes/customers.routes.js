import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";

const router = Router();
router.use(authenticate);

const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const optionalEmail = z.string().trim().email().max(190).transform((value) => value.toLowerCase()).nullable().optional();
const taxIdSchema = z.string().trim().min(1).max(20).transform((value) => value.toUpperCase()).nullable().optional();

const contactSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  position: optionalText(100),
  email: optionalEmail,
  phone: optionalText(40),
  isPrimary: z.boolean().default(false)
});

const createCustomerSchema = z.object({
  customerType: z.enum(["INDIVIDUAL", "COMPANY"]),
  businessName: z.string().trim().min(2).max(180),
  taxId: taxIdSchema,
  email: optionalEmail,
  phone: optionalText(40),
  streetAddress: optionalText(220),
  neighborhood: optionalText(120),
  municipality: optionalText(120),
  state: optionalText(120),
  postalCode: optionalText(12),
  notes: optionalText(6000),
  contacts: z.array(contactSchema).max(30).optional().default([])
}).superRefine((value, context) => {
  if (value.contacts.filter((contact) => contact.isPrimary).length > 1) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["contacts"], message: "Solo puede existir un contacto principal por cliente." });
  }
});

const updateCustomerSchema = z.object({
  customerType: z.enum(["INDIVIDUAL", "COMPANY"]).optional(),
  businessName: z.string().trim().min(2).max(180).optional(),
  taxId: taxIdSchema,
  email: optionalEmail,
  phone: optionalText(40),
  streetAddress: optionalText(220),
  neighborhood: optionalText(120),
  municipality: optionalText(120),
  state: optionalText(120),
  postalCode: optionalText(12),
  notes: optionalText(6000)
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");

const contactUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(150).optional(),
  position: optionalText(100),
  email: optionalEmail,
  phone: optionalText(40),
  isPrimary: z.boolean().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo para actualizar.");

const statusSchema = z.object({ isActive: z.boolean() });
const idSchema = z.coerce.number().int().positive().safe();
const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  customerType: z.enum(["INDIVIDUAL", "COMPANY"]).optional(),
  isActive: z.enum(["true", "false", "all"]).default("true")
});

const fieldMap = {
  customerType: "customer_type",
  businessName: "business_name",
  taxId: "tax_id",
  email: "email",
  phone: "phone",
  streetAddress: "street_address",
  neighborhood: "neighborhood",
  municipality: "municipality",
  state: "state",
  postalCode: "postal_code",
  notes: "notes"
};

function normalizeCustomerData(data) {
  const output = { ...data };
  delete output.contacts;
  if (Object.hasOwn(output, "email") && output.email === "") output.email = null;
  if (Object.hasOwn(output, "taxId") && output.taxId === "") output.taxId = null;
  return output;
}

async function findDuplicateTaxId(executor, taxId, excludeId = null) {
  if (!taxId) return false;
  const sql = excludeId
    ? "SELECT id FROM customers WHERE tax_id = ? AND id <> ? LIMIT 1 FOR UPDATE"
    : "SELECT id FROM customers WHERE tax_id = ? LIMIT 1 FOR UPDATE";
  const params = excludeId ? [taxId, excludeId] : [taxId];
  const [rows] = await executor.execute(sql, params);
  return rows.length > 0;
}

async function customerExists(executor, customerId, { activeOnly = false, forUpdate = false } = {}) {
  const whereActive = activeOnly ? " AND is_active = TRUE" : "";
  const lock = forUpdate ? " FOR UPDATE" : "";
  const [rows] = await executor.execute(
    `SELECT id FROM customers WHERE id = ?${whereActive} LIMIT 1${lock}`,
    [customerId]
  );
  return rows.length > 0;
}

router.get(
  "/",
  requirePermission("customers.read"),
  async (req, res, next) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, message: "Parámetros de búsqueda inválidos.", errors: parsed.error.flatten() });
    }

    const { page, pageSize, q, customerType, isActive } = parsed.data;
    const conditions = [];
    const params = [];

    if (isActive !== "all") {
      conditions.push("c.is_active = ?");
      params.push(isActive === "true");
    }
    if (customerType) {
      conditions.push("c.customer_type = ?");
      params.push(customerType);
    }
    if (q) {
      conditions.push("(c.business_name LIKE ? OR c.tax_id LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR cc.full_name LIKE ?)");
      const term = `%${q}%`;
      params.push(term, term, term, term, term);
    }
    const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const offset = (page - 1) * pageSize;

    try {
      // DISTINCT evita duplicar clientes cuando la búsqueda coincide con varios contactos.
      const countSql = `
        SELECT COUNT(DISTINCT c.id) AS total
        FROM customers c
        LEFT JOIN customer_contacts cc ON cc.customer_id = c.id
        ${whereSql}`;
      const [countRows] = await pool.execute(countSql, params);
      const total = Number(countRows[0]?.total || 0);

      const dataSql = `
        SELECT c.id, c.customer_type AS customerType, c.business_name AS businessName,
               c.tax_id AS taxId, c.email, c.phone,
               c.street_address AS streetAddress, c.neighborhood,
               c.municipality, c.state, c.postal_code AS postalCode,
               c.is_active AS isActive, c.created_at AS createdAt, c.updated_at AS updatedAt,
               (SELECT COUNT(*) FROM customer_contacts x WHERE x.customer_id = c.id) AS contactsCount,
               (SELECT COUNT(*) FROM projects p WHERE p.customer_id = c.id) AS projectsCount
        FROM customers c
        ${q ? "LEFT JOIN customer_contacts cc ON cc.customer_id = c.id" : ""}
        ${whereSql}
        GROUP BY c.id
        ORDER BY c.created_at DESC, c.id DESC
        LIMIT ? OFFSET ?`;
      const [rows] = await pool.execute(dataSql, [...params, pageSize, offset]);

      return res.json({
        ok: true,
        customers: rows,
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(total / pageSize)
        }
      });
    } catch (error) {
      return next(error);
    }
  }
);

router.get(
  "/:id",
  requirePermission("customers.read"),
  async (req, res, next) => {
    const parsedId = idSchema.safeParse(req.params.id);
    if (!parsedId.success) return res.status(400).json({ ok: false, message: "Identificador de cliente inválido." });

    try {
      const [rows] = await pool.execute(
        `SELECT c.id, c.customer_type AS customerType, c.business_name AS businessName,
                c.tax_id AS taxId, c.email, c.phone,
                c.street_address AS streetAddress, c.neighborhood,
                c.municipality, c.state, c.postal_code AS postalCode,
                c.notes, c.is_active AS isActive, c.created_at AS createdAt,
                c.updated_at AS updatedAt
         FROM customers c WHERE c.id = ? LIMIT 1`,
        [parsedId.data]
      );
      if (!rows.length) return res.status(404).json({ ok: false, message: "Cliente no encontrado." });

      const [contacts] = await pool.execute(
        `SELECT id, full_name AS fullName, position, email, phone,
                is_primary AS isPrimary, created_at AS createdAt, updated_at AS updatedAt
         FROM customer_contacts WHERE customer_id = ? ORDER BY is_primary DESC, full_name`,
        [parsedId.data]
      );
      const [summaryRows] = await pool.execute(
        `SELECT
           (SELECT COUNT(*) FROM projects WHERE customer_id = ?) AS projectsCount,
           (SELECT COUNT(*) FROM quotations WHERE customer_id = ?) AS quotationsCount,
           (SELECT COUNT(*) FROM prospects WHERE customer_id = ?) AS linkedProspectsCount`,
        [parsedId.data, parsedId.data, parsedId.data]
      );

      return res.json({ ok: true, customer: { ...rows[0], contacts, summary: summaryRows[0] } });
    } catch (error) {
      return next(error);
    }
  }
);

router.post(
  "/",
  requirePermission("customers.create"),
  async (req, res, next) => {
    const parsed = createCustomerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, message: "Datos de cliente inválidos.", errors: parsed.error.flatten() });
    }

    const data = normalizeCustomerData(parsed.data);
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      if (await findDuplicateTaxId(connection, data.taxId)) {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "Ya existe un cliente registrado con ese RFC o identificador fiscal." });
      }

      const [result] = await connection.execute(
        `INSERT INTO customers
          (customer_type, business_name, tax_id, email, phone, street_address,
           neighborhood, municipality, state, postal_code, notes, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
        [
          data.customerType,
          data.businessName,
          data.taxId ?? null,
          data.email ?? null,
          data.phone ?? null,
          data.streetAddress ?? null,
          data.neighborhood ?? null,
          data.municipality ?? null,
          data.state ?? null,
          data.postalCode ?? null,
          data.notes ?? null
        ]
      );
      const customerId = result.insertId;

      for (const contact of parsed.data.contacts) {
        if (contact.isPrimary) {
          await connection.execute("UPDATE customer_contacts SET is_primary = FALSE WHERE customer_id = ?", [customerId]);
        }
        await connection.execute(
          `INSERT INTO customer_contacts (customer_id, full_name, position, email, phone, is_primary)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [customerId, contact.fullName, contact.position ?? null, contact.email ?? null, contact.phone ?? null, contact.isPrimary]
        );
      }

      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "customers",
        entityId: customerId,
        action: "CREATE",
        newValues: { customerType: data.customerType, businessName: data.businessName, taxId: data.taxId ?? null, email: data.email ?? null },
        ipAddress: req.ip
      });

      await connection.commit();
      return res.status(201).json({ ok: true, message: "Cliente registrado correctamente.", customerId });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ ok: false, message: "Ya existe un registro con esos datos únicos." });
      }
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

router.patch(
  "/:id",
  requirePermission("customers.update"),
  async (req, res, next) => {
    const parsedId = idSchema.safeParse(req.params.id);
    const parsed = updateCustomerSchema.safeParse(req.body);
    if (!parsedId.success || !parsed.success) {
      return res.status(400).json({ ok: false, message: "Datos de actualización inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
    }

    const data = normalizeCustomerData(parsed.data);
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [currentRows] = await connection.execute(
        `SELECT id, customer_type, business_name, tax_id, email, phone,
                street_address, neighborhood, municipality, state, postal_code, notes
         FROM customers WHERE id = ? LIMIT 1 FOR UPDATE`,
        [parsedId.data]
      );
      if (!currentRows.length) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Cliente no encontrado." });
      }
      if (Object.hasOwn(data, "taxId") && data.taxId && await findDuplicateTaxId(connection, data.taxId, parsedId.data)) {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "Otro cliente ya utiliza ese RFC o identificador fiscal." });
      }

      const updates = Object.entries(data).filter(([key]) => fieldMap[key]);
      const assignments = updates.map(([key]) => `${fieldMap[key]} = ?`).join(", ");
      const values = updates.map(([, value]) => value ?? null);
      if (updates.length) {
        await connection.execute(`UPDATE customers SET ${assignments} WHERE id = ?`, [...values, parsedId.data]);
      }

      const oldValues = currentRows[0];
      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "customers",
        entityId: parsedId.data,
        action: "UPDATE",
        oldValues,
        newValues: data,
        ipAddress: req.ip
      });
      await connection.commit();
      return res.json({ ok: true, message: "Cliente actualizado correctamente." });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

router.patch(
  "/:id/status",
  requirePermission("customers.update"),
  async (req, res, next) => {
    const parsedId = idSchema.safeParse(req.params.id);
    const parsed = statusSchema.safeParse(req.body);
    if (!parsedId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Identificador o estado inválido." });

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [rows] = await connection.execute("SELECT is_active FROM customers WHERE id = ? LIMIT 1 FOR UPDATE", [parsedId.data]);
      if (!rows.length) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Cliente no encontrado." });
      }
      await connection.execute("UPDATE customers SET is_active = ? WHERE id = ?", [parsed.data.isActive, parsedId.data]);
      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "customers",
        entityId: parsedId.data,
        action: parsed.data.isActive ? "ACTIVATED" : "DEACTIVATED",
        oldValues: { isActive: Boolean(rows[0].is_active) },
        newValues: { isActive: parsed.data.isActive },
        ipAddress: req.ip
      });
      await connection.commit();
      return res.json({ ok: true, message: parsed.data.isActive ? "Cliente activado correctamente." : "Cliente desactivado correctamente." });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

router.post(
  "/:id/contacts",
  requirePermission("customers.update"),
  async (req, res, next) => {
    const parsedId = idSchema.safeParse(req.params.id);
    const parsed = contactSchema.safeParse(req.body);
    if (!parsedId.success || !parsed.success) {
      return res.status(400).json({ ok: false, message: "Datos de contacto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
    }

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const exists = await customerExists(connection, parsedId.data, { activeOnly: true, forUpdate: true });
      if (!exists) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Cliente no encontrado o inactivo." });
      }
      if (parsed.data.isPrimary) {
        await connection.execute("UPDATE customer_contacts SET is_primary = FALSE WHERE customer_id = ?", [parsedId.data]);
      }
      const [result] = await connection.execute(
        `INSERT INTO customer_contacts (customer_id, full_name, position, email, phone, is_primary)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [parsedId.data, parsed.data.fullName, parsed.data.position ?? null, parsed.data.email ?? null, parsed.data.phone ?? null, parsed.data.isPrimary]
      );
      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "customer_contacts",
        entityId: result.insertId,
        action: "CREATE",
        newValues: { customerId: parsedId.data, ...parsed.data },
        ipAddress: req.ip
      });
      await connection.commit();
      return res.status(201).json({ ok: true, message: "Contacto registrado correctamente.", contactId: result.insertId });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

router.patch(
  "/:id/contacts/:contactId",
  requirePermission("customers.update"),
  async (req, res, next) => {
    const customerId = idSchema.safeParse(req.params.id);
    const contactId = idSchema.safeParse(req.params.contactId);
    const parsed = contactUpdateSchema.safeParse(req.body);
    if (!customerId.success || !contactId.success || !parsed.success) {
      return res.status(400).json({ ok: false, message: "Datos de contacto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
    }

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const exists = await customerExists(connection, customerId.data, { activeOnly: true, forUpdate: true });
      if (!exists) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Cliente no encontrado o inactivo." });
      }
      const [contactRows] = await connection.execute(
        `SELECT id, full_name, position, email, phone, is_primary
         FROM customer_contacts WHERE id = ? AND customer_id = ? LIMIT 1 FOR UPDATE`,
        [contactId.data, customerId.data]
      );
      if (!contactRows.length) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Contacto no encontrado para este cliente." });
      }
      if (parsed.data.isPrimary === true) {
        await connection.execute("UPDATE customer_contacts SET is_primary = FALSE WHERE customer_id = ?", [customerId.data]);
      }
      const fieldMapContact = { fullName: "full_name", position: "position", email: "email", phone: "phone", isPrimary: "is_primary" };
      const updates = Object.entries(parsed.data);
      const assignments = updates.map(([key]) => `${fieldMapContact[key]} = ?`).join(", ");
      const values = updates.map(([, value]) => value ?? null);
      await connection.execute(`UPDATE customer_contacts SET ${assignments} WHERE id = ? AND customer_id = ?`, [...values, contactId.data, customerId.data]);
      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "customer_contacts",
        entityId: contactId.data,
        action: "UPDATE",
        oldValues: contactRows[0],
        newValues: parsed.data,
        ipAddress: req.ip
      });
      await connection.commit();
      return res.json({ ok: true, message: "Contacto actualizado correctamente." });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

router.delete(
  "/:id/contacts/:contactId",
  requirePermission("customers.update"),
  async (req, res, next) => {
    const customerId = idSchema.safeParse(req.params.id);
    const contactId = idSchema.safeParse(req.params.contactId);
    if (!customerId.success || !contactId.success) return res.status(400).json({ ok: false, message: "Identificadores inválidos." });

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT id, full_name, email, phone, is_primary
         FROM customer_contacts WHERE id = ? AND customer_id = ? LIMIT 1 FOR UPDATE`,
        [contactId.data, customerId.data]
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(404).json({ ok: false, message: "Contacto no encontrado para este cliente." });
      }
      await connection.execute("DELETE FROM customer_contacts WHERE id = ? AND customer_id = ?", [contactId.data, customerId.data]);
      await writeAudit(connection, {
        userId: req.auth.userId,
        entityName: "customer_contacts",
        entityId: contactId.data,
        action: "DELETE",
        oldValues: rows[0],
        ipAddress: req.ip
      });
      await connection.commit();
      return res.json({ ok: true, message: "Contacto eliminado correctamente." });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      connection?.release();
    }
  }
);

export default router;
