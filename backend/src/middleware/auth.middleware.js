import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { pool } from "../config/database.js";

const JWT_ISSUER = "aquacontrol360-api";
const JWT_AUDIENCE = "aquacontrol360-client";

/** Verifica el access token y vuelve a consultar el usuario/permisos en MySQL.
 * Así, desactivar una cuenta o modificar sus permisos surte efecto sin esperar
 * a que caduque el token.
 */
export async function authenticate(req, res, next) {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({ ok: false, message: "Se requiere un token Bearer." });
  }

  let payload;
  try {
    payload = jwt.verify(match[1], env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE
    });
  } catch {
    return res.status(401).json({ ok: false, message: "Token inválido o expirado." });
  }

  if (payload.typ !== "access" || !/^\d+$/.test(String(payload.sub || ""))) {
    return res.status(401).json({ ok: false, message: "Token inválido." });
  }

  try {
    const [users] = await pool.execute(
      `SELECT u.id, u.full_name, u.email, u.role_id, u.employee_id,
              u.is_active, r.name AS role_name, r.is_active AS role_is_active
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       LIMIT 1`,
      [payload.sub]
    );

    const user = users[0];
    if (!user || !user.is_active || !user.role_is_active) {
      return res.status(401).json({ ok: false, message: "La cuenta está inactiva o no existe." });
    }

    const [permissionRows] = await pool.execute(
      `SELECT p.code
       FROM role_permissions rp
       INNER JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = ?
       ORDER BY p.code`,
      [user.role_id]
    );

    req.auth = {
      userId: user.id,
      fullName: user.full_name,
      email: user.email,
      roleId: user.role_id,
      role: user.role_name,
      employeeId: user.employee_id,
      permissions: permissionRows.map((row) => row.code)
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requirePermission(permissionCode) {
  return (req, res, next) => {
    if (!req.auth) {
      return res.status(401).json({ ok: false, message: "Autenticación requerida." });
    }
    if (!req.auth.permissions.includes(permissionCode)) {
      return res.status(403).json({
        ok: false,
        message: "No tienes permiso para realizar esta operación.",
        requiredPermission: permissionCode
      });
    }
    return next();
  };
}

export function requireRole(roleName) {
  return (req, res, next) => {
    if (!req.auth) {
      return res.status(401).json({ ok: false, message: "Autenticación requerida." });
    }
    if (req.auth.role !== roleName) {
      return res.status(403).json({ ok: false, message: "Esta operación requiere un administrador." });
    }
    return next();
  };
}

export const jwtOptions = {
  issuer: JWT_ISSUER,
  audience: JWT_AUDIENCE
};
