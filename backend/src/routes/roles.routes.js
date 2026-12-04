import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission, requireRole } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";

const router = Router();
router.use(authenticate, requirePermission("users.manage"));

router.get("/", async (_req, res, next) => {
  try {
    const [roles] = await pool.query(
      `SELECT r.id, r.name, r.description, r.is_active,
              COUNT(rp.permission_id) AS permission_count
       FROM roles r
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       GROUP BY r.id, r.name, r.description, r.is_active
       ORDER BY r.name`
    );
    return res.json({ ok: true, roles });
  } catch (error) {
    return next(error);
  }
});

router.get("/permissions", async (_req, res, next) => {
  try {
    const [permissions] = await pool.query(
      "SELECT id, code, module, action, description FROM permissions ORDER BY module, action, code"
    );
    return res.json({ ok: true, permissions });
  } catch (error) {
    return next(error);
  }
});

router.get("/:id/permissions", async (req, res, next) => {
  const roleId = Number(req.params.id);
  if (!Number.isSafeInteger(roleId) || roleId <= 0) {
    return res.status(400).json({ ok: false, message: "Identificador de rol inválido." });
  }
  try {
    const [rows] = await pool.execute(
      `SELECT r.id AS role_id, r.name AS role_name, p.id AS permission_id,
              p.code, p.module, p.action, p.description
       FROM roles r
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
       WHERE r.id = ?
       ORDER BY p.module, p.action, p.code`, [roleId]
    );
    if (!rows.length) return res.status(404).json({ ok: false, message: "Rol no encontrado." });
    return res.json({
      ok: true,
      role: { id: rows[0].role_id, name: rows[0].role_name },
      permissions: rows.filter((row) => row.permission_id !== null).map((row) => ({
        id: row.permission_id, code: row.code, module: row.module, action: row.action, description: row.description
      }))
    });
  } catch (error) {
    return next(error);
  }
});

const permissionsSchema = z.object({
  permissionIds: z.array(z.coerce.number().int().positive()).max(200)
});

router.put("/:id/permissions", requireRole("Administrador"), async (req, res, next) => {
  const roleId = Number(req.params.id);
  const parsed = permissionsSchema.safeParse(req.body);
  if (!Number.isSafeInteger(roleId) || roleId <= 0 || !parsed.success) {
    return res.status(400).json({ ok: false, message: "Rol o lista de permisos inválida.", errors: parsed.success ? undefined : parsed.error.flatten() });
  }
  const permissionIds = [...new Set(parsed.data.permissionIds)];
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [roleRows] = await connection.execute("SELECT id, name FROM roles WHERE id = ? FOR UPDATE", [roleId]);
    if (!roleRows.length) {
      await connection.rollback();
      return res.status(404).json({ ok: false, message: "Rol no encontrado." });
    }
    if (roleRows[0].name === "Administrador") {
      await connection.rollback();
      return res.status(409).json({ ok: false, message: "Los permisos del rol Administrador se mantienen completos y no se editan desde esta operación." });
    }
    if (permissionIds.length) {
      const placeholders = permissionIds.map(() => "?").join(",");
      const [found] = await connection.query(
        `SELECT id FROM permissions WHERE id IN (${placeholders})`, permissionIds
      );
      if (found.length !== permissionIds.length) {
        await connection.rollback();
        return res.status(400).json({ ok: false, message: "Uno o más permisos no existen." });
      }
    }

    const [oldRows] = await connection.execute(
      "SELECT permission_id FROM role_permissions WHERE role_id = ? ORDER BY permission_id", [roleId]
    );
    await connection.execute("DELETE FROM role_permissions WHERE role_id = ?", [roleId]);
    for (const permissionId of permissionIds) {
      await connection.execute(
        "INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)",
        [roleId, permissionId]
      );
    }
    await writeAudit(connection, {
      userId: req.auth.userId,
      entityName: "roles",
      entityId: roleId,
      action: "PERMISSIONS_UPDATED",
      oldValues: { permissionIds: oldRows.map((row) => row.permission_id) },
      newValues: { permissionIds },
      ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Permisos del rol actualizados.", permissionIds });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally {
    connection?.release();
  }
});

export default router;
