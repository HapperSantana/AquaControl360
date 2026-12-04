import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { calculateStockStatus, calculateWeightedAverageCost } from "../utils/inventory-rules.js";

const router = Router();
router.use(authenticate);

const idSchema = z.coerce.number().int().positive().safe();
const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const positive = (max = 999999999) => z.coerce.number().finite().positive().max(max);
const nonNegative = (max = 999999999) => z.coerce.number().finite().min(0).max(max);
const dateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/).optional();
const productUpdateSchema = z.object({
  name: z.string().trim().min(2).max(180).optional(),
  unitOfMeasure: z.string().trim().min(1).max(30).optional(),
  minimumStock: nonNegative(999999999).optional(),
  isActive: z.boolean().optional()
}).strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo.");
const adjustmentSchema = z.object({
  productId: idSchema,
  direction: z.enum(["IN", "OUT"]),
  quantity: positive(),
  unitCost: nonNegative(999999999.9999).optional(),
  movementAt: dateTimeSchema,
  storageLocation: optionalText(100),
  reference: z.string().trim().min(2).max(100),
  reason: z.string().trim().min(5).max(4000),
  notes: optionalText(12000)
}).strict().superRefine((value, ctx) => {
  if (value.direction === "IN" && value.unitCost === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["unitCost"], message: "Indica el costo unitario de la entrada." });
  }
});
const supplierSchema = z.object({
  businessName: z.string().trim().min(2).max(180),
  taxId: optionalText(20),
  contactName: optionalText(150),
  email: z.string().trim().email().max(190).nullable().optional(),
  phone: optionalText(40),
  address: optionalText(255)
}).strict();
const supplierUpdateSchema = supplierSchema.partial().strict().refine((value) => Object.keys(value).length > 0, "Debes enviar al menos un campo.");

function normalizeDateTime(value) {
  if (!value) return null;
  const normalized = value.replace("T", " ");
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized;
}
function duplicate(error) { return error?.code === "ER_DUP_ENTRY"; }

const stockSelect = `
  SELECT p.id, p.sku, p.name, p.product_type AS productType,
         p.unit_of_measure AS unitOfMeasure, p.minimum_stock AS minimumStock,
         p.average_cost AS averageCost, p.is_active AS isActive,
         COALESCE(SUM(CASE
           WHEN im.movement_type IN ('PURCHASE_IN','RETURN_IN','ADJUSTMENT_IN','TRANSFER_IN') THEN im.quantity
           WHEN im.movement_type IN ('ISSUE_OUT','ADJUSTMENT_OUT','TRANSFER_OUT') THEN -im.quantity
           ELSE 0 END), 0) AS currentStock
  FROM inventory_products p
  LEFT JOIN inventory_movements im ON im.product_id = p.id`;

router.get("/products/low-stock", requirePermission("inventory.stock.read"), async (_req, res, next) => {
  try {
    const [rows] = await pool.query(`${stockSelect} WHERE p.is_active = TRUE GROUP BY p.id HAVING currentStock <= p.minimum_stock ORDER BY p.name`);
    return res.json({ ok: true, products: rows.map((row) => ({ ...row, stockStatus: calculateStockStatus(row.currentStock, row.minimumStock) })) });
  } catch (error) { return next(error); }
});

router.get("/products", requirePermission("inventory.stock.read"), async (req, res, next) => {
  const type = req.query.type ? String(req.query.type).toUpperCase() : "ALL";
  const allowedTypes = ["ALL", "FUEL", "DRILLING_FLUID", "MATERIAL", "SPARE_PART", "PUMP", "SOLAR_COMPONENT", "OTHER"];
  if (!allowedTypes.includes(type)) return res.status(400).json({ ok: false, message: "Tipo de producto inválido." });
  const includeInactive = String(req.query.includeInactive || "false") === "true";
  try {
    const [rows] = await pool.execute(
      `${stockSelect}
       WHERE (? = 'ALL' OR p.product_type = ?)
         AND (? = TRUE OR p.is_active = TRUE)
       GROUP BY p.id ORDER BY p.product_type, p.name`,
      [type, type, includeInactive]
    );
    return res.json({ ok: true, products: rows.map((row) => ({ ...row, stockStatus: calculateStockStatus(row.currentStock, row.minimumStock) })) });
  } catch (error) { return next(error); }
});

router.get("/products/:id/movements", requirePermission("inventory.stock.read"), async (req, res, next) => {
  const productId = idSchema.safeParse(req.params.id);
  if (!productId.success) return res.status(400).json({ ok: false, message: "Producto inválido." });
  try {
    const [products] = await pool.execute("SELECT id, sku, name, unit_of_measure FROM inventory_products WHERE id = ? LIMIT 1", [productId.data]);
    if (!products.length) return res.status(404).json({ ok: false, message: "Producto no encontrado." });
    const [rows] = await pool.execute(
      `SELECT im.id, im.movement_type AS movementType, im.movement_at AS movementAt,
              im.quantity, im.unit_of_measure AS unitOfMeasure, im.unit_cost AS unitCost,
              im.total_cost AS totalCost, im.storage_location AS storageLocation,
              im.project_id AS projectId, im.well_id AS wellId, im.work_order_id AS workOrderId,
              im.machinery_id AS machineryId, im.supplier_id AS supplierId,
              im.reference, im.notes, u.full_name AS createdBy
       FROM inventory_movements im INNER JOIN users u ON u.id = im.created_by
       WHERE im.product_id = ? ORDER BY im.movement_at DESC, im.id DESC LIMIT 500`,
      [productId.data]
    );
    return res.json({ ok: true, product: products[0], movements: rows });
  } catch (error) { return next(error); }
});

router.patch("/products/:id", requirePermission("inventory.manage"), async (req, res, next) => {
  const productId = idSchema.safeParse(req.params.id);
  const parsed = productUpdateSchema.safeParse(req.body);
  if (!productId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de producto inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const map = { name: "name", unitOfMeasure: "unit_of_measure", minimumStock: "minimum_stock", isActive: "is_active" };
  try {
    const [existing] = await pool.execute("SELECT id FROM inventory_products WHERE id = ? LIMIT 1", [productId.data]);
    if (!existing.length) return res.status(404).json({ ok: false, message: "Producto no encontrado." });
    const entries = Object.entries(parsed.data);
    const assignments = entries.map(([key]) => `\`${map[key]}\` = ?`).join(", ");
    await pool.execute(`UPDATE inventory_products SET ${assignments} WHERE id = ?`, [...entries.map(([, value]) => value), productId.data]);
    await writeAudit(pool, { userId: req.auth.userId, entityName: "inventory_products", entityId: productId.data, action: "UPDATE", newValues: parsed.data, ipAddress: req.ip });
    return res.json({ ok: true, message: "Producto actualizado." });
  } catch (error) { return next(error); }
});

router.post("/adjustments", requirePermission("inventory.adjust"), async (req, res, next) => {
  const parsed = adjustmentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de ajuste inválidos.", errors: parsed.error.flatten() });
  const value = parsed.data;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [products] = await connection.execute("SELECT * FROM inventory_products WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE", [value.productId]);
    if (!products.length) { await connection.rollback(); return res.status(404).json({ ok: false, message: "Producto no encontrado o inactivo." }); }
    const product = products[0];
    const [balanceRows] = await connection.execute(
      `SELECT COALESCE(SUM(CASE
         WHEN movement_type IN ('PURCHASE_IN','RETURN_IN','ADJUSTMENT_IN','TRANSFER_IN') THEN quantity
         WHEN movement_type IN ('ISSUE_OUT','ADJUSTMENT_OUT','TRANSFER_OUT') THEN -quantity
         ELSE 0 END),0) AS currentStock
       FROM inventory_movements WHERE product_id = ?`, [value.productId]
    );
    const currentStock = Number(balanceRows[0].currentStock);
    const isIn = value.direction === "IN";
    if (!isIn && currentStock + 0.000001 < value.quantity) {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: "El ajuste dejaría una existencia negativa.", currentStock, requested: value.quantity });
    }
    const unitCost = isIn ? Number(value.unitCost) : Number(product.average_cost);
    const totalCost = Number((value.quantity * unitCost).toFixed(2));
    const movementType = isIn ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT";
    const [result] = await connection.execute(
      `INSERT INTO inventory_movements (product_id, movement_type, movement_at, quantity,
       unit_of_measure, unit_cost, total_cost, storage_location, reference, notes, created_by)
       VALUES (?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?, ?, ?, ?, ?, ?)`,
      [value.productId, movementType, normalizeDateTime(value.movementAt), value.quantity,
       product.unit_of_measure, unitCost, totalCost, value.storageLocation ?? null,
       value.reference, `${value.reason}${value.notes ? ` | ${value.notes}` : ""}`, req.auth.userId]
    );
    let averageCostAfter = Number(product.average_cost);
    if (isIn) {
      averageCostAfter = calculateWeightedAverageCost(currentStock, product.average_cost, value.quantity, unitCost);
      await connection.execute("UPDATE inventory_products SET average_cost = ? WHERE id = ?", [averageCostAfter, value.productId]);
    }
    const stockAfter = Number((currentStock + (isIn ? value.quantity : -value.quantity)).toFixed(3));
    await writeAudit(connection, { userId: req.auth.userId, entityName: "inventory_movements", entityId: result.insertId, action: movementType, oldValues: { currentStock }, newValues: { ...value, movementType, unitCost, totalCost, stockAfter, averageCostAfter }, ipAddress: req.ip });
    await connection.commit();
    return res.status(201).json({ ok: true, message: "Ajuste de inventario registrado.", movementId: result.insertId, movementType, stockBefore: currentStock, stockAfter, unitCost, totalCost, averageCostAfter, note: "El ajuste de inventario no genera automáticamente un costo de proyecto. Para consumo operativo utiliza las salidas de combustible o fluidos del módulo de operaciones." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally { connection?.release(); }
});

router.get("/suppliers", requirePermission("inventory.stock.read"), async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, business_name AS businessName, tax_id AS taxId, contact_name AS contactName,
              email, phone, address, is_active AS isActive
       FROM suppliers ORDER BY business_name`
    );
    return res.json({ ok: true, suppliers: rows });
  } catch (error) { return next(error); }
});

router.post("/suppliers", requirePermission("suppliers.manage"), async (req, res, next) => {
  const parsed = supplierSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, message: "Datos de proveedor inválidos.", errors: parsed.error.flatten() });
  const v = parsed.data;
  try {
    const [result] = await pool.execute(
      `INSERT INTO suppliers (business_name, tax_id, contact_name, email, phone, address)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [v.businessName, v.taxId ?? null, v.contactName ?? null, v.email ?? null, v.phone ?? null, v.address ?? null]
    );
    await writeAudit(pool, { userId: req.auth.userId, entityName: "suppliers", entityId: result.insertId, action: "CREATE", newValues: v, ipAddress: req.ip });
    return res.status(201).json({ ok: true, message: "Proveedor registrado.", supplierId: result.insertId });
  } catch (error) {
    if (duplicate(error)) return res.status(409).json({ ok: false, message: "Ya existe un proveedor con esos datos únicos." });
    return next(error);
  }
});

router.patch("/suppliers/:id", requirePermission("suppliers.manage"), async (req, res, next) => {
  const supplierId = idSchema.safeParse(req.params.id);
  const parsed = supplierUpdateSchema.safeParse(req.body);
  if (!supplierId.success || !parsed.success) return res.status(400).json({ ok: false, message: "Datos de proveedor inválidos.", errors: parsed.success ? undefined : parsed.error.flatten() });
  const map = { businessName: "business_name", taxId: "tax_id", contactName: "contact_name", email: "email", phone: "phone", address: "address" };
  try {
    const entries = Object.entries(parsed.data);
    const assignments = entries.map(([key]) => `\`${map[key]}\` = ?`).join(", ");
    const [result] = await pool.execute(`UPDATE suppliers SET ${assignments} WHERE id = ? AND is_active = TRUE`, [...entries.map(([, value]) => value), supplierId.data]);
    if (!result.affectedRows) return res.status(404).json({ ok: false, message: "Proveedor no encontrado o inactivo." });
    await writeAudit(pool, { userId: req.auth.userId, entityName: "suppliers", entityId: supplierId.data, action: "UPDATE", newValues: parsed.data, ipAddress: req.ip });
    return res.json({ ok: true, message: "Proveedor actualizado." });
  } catch (error) { return next(error); }
});

export default router;
