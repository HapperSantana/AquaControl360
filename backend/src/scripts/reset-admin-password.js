import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../config/database.js";
import { writeAudit } from "../utils/audit.js";

function askHidden(promptText) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Ejecuta este script desde una terminal interactiva de WSL para capturar la contraseña de forma oculta.");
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
  let email;
  try {
    email = (await rl.question("Correo exacto del administrador: ")).trim().toLowerCase();
  } finally {
    rl.close();
  }

  const newPassword = await askHidden("Nueva contraseña (mínimo 12 caracteres; no se mostrará): ");
  const confirmation = await askHidden("Confirma la nueva contraseña: ");

  const parsed = z.object({
    email: z.string().email().max(190),
    password: z.string().min(12).max(128)
  }).safeParse({ email, password: newPassword });

  if (!parsed.success) {
    throw new Error("Correo inválido o contraseña fuera del rango permitido (12 a 128 caracteres).");
  }
  if (newPassword !== confirmation) {
    throw new Error("Las contraseñas no coinciden. No se modificó la cuenta.");
  }

  const connection = await pool.getConnection();
  try {
    const [rows] = await connection.execute(
      `SELECT u.id, u.email, u.is_active, r.name AS role_name, r.is_active AS role_is_active
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE LOWER(u.email) = LOWER(?)
       LIMIT 1`,
      [parsed.data.email]
    );

    const user = rows[0];
    if (!user) throw new Error("No existe una cuenta con ese correo.");
    if (user.role_name !== "Administrador") {
      throw new Error("La cuenta encontrada no tiene el rol Administrador. No se modificó.");
    }
    if (!user.is_active || !user.role_is_active) {
      throw new Error("La cuenta o el rol están inactivos. Activa la cuenta mediante el procedimiento administrativo antes de restablecer la contraseña.");
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    await connection.beginTransaction();
    await connection.execute(
      "UPDATE users SET password_hash = ? WHERE id = ?",
      [passwordHash, user.id]
    );

    await writeAudit(connection, {
      userId: null,
      entityName: "users",
      entityId: user.id,
      action: "ADMIN_PASSWORD_RESET_CLI",
      newValues: { email: user.email, method: "local-cli" },
      ipAddress: null
    });

    await connection.commit();
    console.log("\nContraseña del administrador restablecida correctamente.");
    console.log("Ya puedes iniciar sesión con la nueva contraseña.");
    console.log("No compartas la contraseña ni la guardes en archivos del proyecto.");
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

main()
  .catch((error) => {
    console.error(`\nNo se pudo restablecer la contraseña: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
