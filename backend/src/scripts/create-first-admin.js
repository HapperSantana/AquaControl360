import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../config/database.js";
import { writeAudit } from "../utils/audit.js";

function askHidden(promptText) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Ejecuta este comando desde una terminal interactiva de WSL para capturar la contraseña de forma oculta.");
  }
  return new Promise((resolve, reject) => {
    let value = "";
    stdout.write(promptText);
    stdin.setRawMode(true);
    stdin.resume();
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      stdout.write("\n");
    };
    const onData = (buffer) => {
      const char = buffer.toString("utf8");
      if (char === "\u0003") {
        cleanup();
        reject(new Error("Operación cancelada."));
      } else if (char === "\r" || char === "\n") {
        cleanup();
        resolve(value);
      } else if (char === "\u007f" || char === "\b") {
        value = value.slice(0, -1);
        stdout.write("\b \b");
      } else if (char >= " " && char.length === 1) {
        value += char;
        stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  let fullName;
  let email;
  try {
    fullName = (await rl.question("Nombre del primer administrador: ")).trim();
    email = (await rl.question("Correo del primer administrador: ")).trim().toLowerCase();
  } finally {
    rl.close();
  }

  const password = await askHidden("Contraseña (mínimo 12 caracteres; no se mostrará): ");
  const confirmation = await askHidden("Confirma la contraseña: ");
  const input = z.object({
    fullName: z.string().min(2).max(150),
    email: z.string().email().max(190),
    password: z.string().min(12).max(128)
  }).safeParse({ fullName, email, password });

  if (!input.success) throw new Error("Nombre, correo o contraseña inválidos. La contraseña debe tener entre 12 y 128 caracteres.");
  if (password !== confirmation) throw new Error("Las contraseñas no coinciden.");

  const connection = await pool.getConnection();
  let lockAcquired = false;
  try {
    const [lockRows] = await connection.query(
      "SELECT GET_LOCK('aquacontrol360_create_first_admin', 10) AS acquired"
    );
    lockAcquired = Number(lockRows[0]?.acquired) === 1;
    if (!lockAcquired) throw new Error("No se pudo obtener el bloqueo para crear al primer administrador. Intenta nuevamente.");

    const [countRows] = await connection.query("SELECT COUNT(*) AS total FROM users");
    if (Number(countRows[0].total) > 0) {
      throw new Error("Ya existe al menos un usuario. El alta inicial está bloqueada para evitar crear administradores por este procedimiento.");
    }

    const [roleRows] = await connection.execute(
      "SELECT id FROM roles WHERE name = 'Administrador' AND is_active = TRUE LIMIT 1"
    );
    if (!roleRows.length) {
      throw new Error("No se encontró el rol Administrador. Ejecuta primero el script de catálogos iniciales.");
    }
    const [permissionRows] = await connection.execute(
      "SELECT COUNT(*) AS total FROM role_permissions WHERE role_id = ?",
      [roleRows[0].id]
    );
    if (Number(permissionRows[0].total) === 0) {
      throw new Error("El rol Administrador no tiene permisos asignados. Vuelve a ejecutar el script de catálogos iniciales.");
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `INSERT INTO users (role_id, full_name, email, password_hash, is_active)
       VALUES (?, ?, ?, ?, TRUE)`,
      [roleRows[0].id, fullName, email, passwordHash]
    );

    await writeAudit(connection, {
      userId: result.insertId,
      entityName: "users",
      entityId: result.insertId,
      action: "FIRST_ADMIN_CREATED",
      newValues: { fullName, email, role: "Administrador" },
      ipAddress: null
    });
    await connection.commit();
    console.log(`\nAdministrador creado correctamente. ID: ${result.insertId}`);
    console.log("Por seguridad, no compartas la contraseña ni la guardes en archivos del proyecto.");
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    if (lockAcquired) {
      await connection.query("SELECT RELEASE_LOCK('aquacontrol360_create_first_admin')").catch(() => {});
    }
    connection.release();
  }

}

main()
  .catch((error) => {
    console.error(`\nNo se pudo crear el administrador: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
