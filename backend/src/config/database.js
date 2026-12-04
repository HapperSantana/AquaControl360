import mysql from "mysql2/promise";
import { env } from "./env.js";

// No activar decimalNumbers: MySQL DECIMAL se conserva como string para
// evitar pérdida de precisión en importes financieros.
export const pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  waitForConnections: true,
  connectionLimit: env.DB_CONNECTION_LIMIT,
  maxIdle: env.DB_CONNECTION_LIMIT,
  idleTimeout: 60_000,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0
});

// Si una instancia termina sin cerrar el pool (p. ej. un redeploy en Clever
// Cloud), MySQL conserva sus sesiones hasta wait_timeout (8 h por defecto) y
// ocupan el límite de conexiones del plan. Con 10 minutos esas sesiones
// huérfanas se liberan solas; el pool descarta las conexiones que MySQL cierra.
pool.pool.on("connection", (connection) => {
  connection.query("SET SESSION wait_timeout = 600");
});

export async function verifyDatabaseConnection() {
  const [rows] = await pool.query(
    "SELECT DATABASE() AS database_name, VERSION() AS mysql_version"
  );
  return rows[0];
}
