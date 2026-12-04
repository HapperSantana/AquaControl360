import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { pool } from "../config/database.js";
import { env } from "../config/env.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { writeAudit } from "../utils/audit.js";
import { jwtOptions } from "../middleware/auth.middleware.js";

const router = Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { ok: false, message: "Demasiados intentos. Intenta nuevamente en 15 minutos." }
});

const loginSchema = z.object({
  email: z.string().trim().email().max(190),
  password: z.string().min(1).max(128)
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(12, "La nueva contraseña debe tener al menos 12 caracteres.").max(128)
});

router.post("/login", loginLimiter, async (req, res, next) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, message: "Datos de inicio de sesión inválidos.", errors: parsed.error.flatten() });
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const [rows] = await pool.execute(
      `SELECT u.id, u.full_name, u.email, u.password_hash, u.role_id,
              u.employee_id, u.is_active, r.name AS role_name, r.is_active AS role_is_active
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.email = ?
       LIMIT 1`,
      [email]
    );

    const user = rows[0];
    const passwordIsValid = user
      ? await bcrypt.compare(parsed.data.password, user.password_hash)
      : false;

    if (!user || !passwordIsValid || !user.is_active || !user.role_is_active) {
      return res.status(401).json({ ok: false, message: "Correo o contraseña incorrectos, o cuenta inactiva." });
    }

    const [permissionRows] = await pool.execute(
      `SELECT p.code
       FROM role_permissions rp
       INNER JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = ?
       ORDER BY p.code`,
      [user.role_id]
    );

    await pool.execute("UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?", [user.id]);
    await writeAudit(pool, {
      userId: user.id,
      entityName: "users",
      entityId: user.id,
      action: "LOGIN",
      newValues: { email: user.email },
      ipAddress: req.ip
    });

    const token = jwt.sign(
      { typ: "access" },
      env.JWT_SECRET,
      { ...jwtOptions, subject: String(user.id), expiresIn: env.JWT_EXPIRES_IN, algorithm: "HS256" }
    );

    return res.status(200).json({
      ok: true,
      message: "Inicio de sesión correcto.",
      token,
      tokenType: "Bearer",
      expiresIn: env.JWT_EXPIRES_IN,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        roleId: user.role_id,
        role: user.role_name,
        employeeId: user.employee_id,
        permissions: permissionRows.map((row) => row.code)
      }
    });
  } catch (error) {
    return next(error);
  }
});

router.get("/me", authenticate, (req, res) => {
  return res.json({ ok: true, user: req.auth });
});

router.patch("/change-password", authenticate, async (req, res, next) => {
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, message: "Datos de contraseña inválidos.", errors: parsed.error.flatten() });
  }

  try {
    const [rows] = await pool.execute("SELECT password_hash FROM users WHERE id = ? LIMIT 1", [req.auth.userId]);
    const currentIsValid = rows[0] && await bcrypt.compare(parsed.data.currentPassword, rows[0].password_hash);
    if (!currentIsValid) {
      return res.status(400).json({ ok: false, message: "La contraseña actual no es correcta." });
    }

    const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
    await pool.execute("UPDATE users SET password_hash = ? WHERE id = ?", [newHash, req.auth.userId]);
    await writeAudit(pool, {
      userId: req.auth.userId,
      entityName: "users",
      entityId: req.auth.userId,
      action: "PASSWORD_CHANGED",
      ipAddress: req.ip
    });

    return res.json({ ok: true, message: "Contraseña actualizada. Inicia sesión nuevamente en tus otros dispositivos." });
  } catch (error) {
    return next(error);
  }
});

export default router;
