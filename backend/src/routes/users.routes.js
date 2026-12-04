import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../config/database.js";
import { authenticate, requirePermission, requireRole } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";

const router = Router();
router.use(authenticate, requirePermission("users.manage"));

const createUserSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(190),
  password: z.string().min(12).max(128),
  roleId: z.coerce.number().int().positive(),
  employeeId: z.union([z.coerce.number().int().positive(), z.null()]).optional()
});

const roleSchema = z.object({ roleId: z.coerce.number().int().positive() });
const statusSchema = z.object({ isActive: z.boolean() });

router.get("/", async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.role_id, r.name AS role_name,
              u.employee_id, e.employee_number, e.job_title,
              u.is_active, u.last_login_at, u.created_at
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       LEFT JOIN employees e ON e.id = u.employee_id
       ORDER BY u.full_name, u.id`
    );
    return res.json({ ok: true, users: rows });
  } catch (error) {
    return next(error);
  }
});

router.post("/", async (req, res, next) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, message: "Datos de usuario inválidos.", errors: parsed.error.flatten() });
  }

  const data = parsed.data;
  const email = data.email.toLowerCase();
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [roleRows] = await connection.execute(
      "SELECT id, name FROM roles WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE",
      [data.roleId]
    );
    if (!roleRows.length) {
      await connection.rollback();
      return res.status(400).json({ ok: false, message: "El rol seleccionado no existe o está inactivo." });
    }
    if (roleRows[0].name === "Administrador" && req.auth.role !== "Administrador") {
      await connection.rollback();
      return res.status(403).json({ ok: false, message: "Solo un administrador puede asignar el rol Administrador." });
    }

    const passwordHash = await bcrypt.hash(data.password, 12);
    const [result] = await connection.execute(
      `INSERT INTO users (role_id, employee_id, full_name, email, password_hash, is_active)
       VALUES (?, ?, ?, ?, ?, TRUE)`,
      [data.roleId, data.employeeId ?? null, data.fullName, email, passwordHash]
    );

    await writeAudit(connection, {
      userId: req.auth.userId,
      entityName: "users",
      entityId: result.insertId,
      action: "CREATE",
      newValues: { fullName: data.fullName, email, role: roleRows[0].name, employeeId: data.employeeId ?? null },
      ipAddress: req.ip
    });

    await connection.commit();
    return res.status(201).json({ ok: true, message: "Usuario creado correctamente.", userId: result.insertId });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ ok: false, message: "El correo o empleado ya está asociado a otro usuario." });
    }
    return next(error);
  } finally {
    connection?.release();
  }
});

router.patch("/:id/role", async (req, res, next) => {
  const userId = Number(req.params.id);
  const parsed = roleSchema.safeParse(req.body);
  if (!Number.isSafeInteger(userId) || userId <= 0 || !parsed.success) {
    return res.status(400).json({ ok: false, message: "Identificador o rol inválido." });
  }
  if (userId === Number(req.auth.userId)) {
    return res.status(400).json({ ok: false, message: "No puedes cambiar tu propio rol desde esta operación." });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [targetRows] = await connection.execute(
      `SELECT u.id, u.role_id, r.name AS role_name
       FROM users u INNER JOIN roles r ON r.id = u.role_id
       WHERE u.id = ? FOR UPDATE`, [userId]
    );
    const [newRoleRows] = await connection.execute(
      "SELECT id, name FROM roles WHERE id = ? AND is_active = TRUE LIMIT 1",
      [parsed.data.roleId]
    );
    if (!targetRows.length || !newRoleRows.length) {
      await connection.rollback();
      return res.status(404).json({ ok: false, message: "Usuario o rol no encontrado." });
    }
    if (newRoleRows[0].name === "Administrador" && req.auth.role !== "Administrador") {
      await connection.rollback();
      return res.status(403).json({ ok: false, message: "Solo un administrador puede asignar el rol Administrador." });
    }
    if (targetRows[0].role_name === "Administrador" && req.auth.role !== "Administrador") {
      await connection.rollback();
      return res.status(403).json({ ok: false, message: "Solo un administrador puede modificar otro administrador." });
    }

    await connection.execute("UPDATE users SET role_id = ? WHERE id = ?", [parsed.data.roleId, userId]);
    await writeAudit(connection, {
      userId: req.auth.userId,
      entityName: "users",
      entityId: userId,
      action: "ROLE_CHANGED",
      oldValues: { role: targetRows[0].role_name },
      newValues: { role: newRoleRows[0].name },
      ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: "Rol actualizado correctamente." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally {
    connection?.release();
  }
});

router.patch("/:id/status", async (req, res, next) => {
  const userId = Number(req.params.id);
  const parsed = statusSchema.safeParse(req.body);
  if (!Number.isSafeInteger(userId) || userId <= 0 || !parsed.success) {
    return res.status(400).json({ ok: false, message: "Identificador o estado inválido." });
  }
  if (userId === Number(req.auth.userId) && parsed.data.isActive === false) {
    return res.status(400).json({ ok: false, message: "No puedes desactivar tu propia cuenta." });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [targetRows] = await connection.execute(
      `SELECT u.id, u.is_active, r.name AS role_name
       FROM users u INNER JOIN roles r ON r.id = u.role_id
       WHERE u.id = ? FOR UPDATE`, [userId]
    );
    if (!targetRows.length) {
      await connection.rollback();
      return res.status(404).json({ ok: false, message: "Usuario no encontrado." });
    }
    if (targetRows[0].role_name === "Administrador" && parsed.data.isActive === false) {
      const [adminRows] = await connection.query(
        `SELECT COUNT(*) AS active_admins
         FROM users u INNER JOIN roles r ON r.id = u.role_id
         WHERE r.name = 'Administrador' AND u.is_active = TRUE`
      );
      if (Number(adminRows[0].active_admins) <= 1) {
        await connection.rollback();
        return res.status(409).json({ ok: false, message: "No puedes desactivar al último administrador activo." });
      }
    }

    await connection.execute("UPDATE users SET is_active = ? WHERE id = ?", [parsed.data.isActive, userId]);
    await writeAudit(connection, {
      userId: req.auth.userId,
      entityName: "users",
      entityId: userId,
      action: parsed.data.isActive ? "ACTIVATED" : "DEACTIVATED",
      oldValues: { isActive: Boolean(targetRows[0].is_active) },
      newValues: { isActive: parsed.data.isActive },
      ipAddress: req.ip
    });
    await connection.commit();
    return res.json({ ok: true, message: parsed.data.isActive ? "Usuario activado." : "Usuario desactivado." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return next(error);
  } finally {
    connection?.release();
  }
});

export default router;
