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

export async function verifyDatabaseConnection() {
  const [rows] = await pool.query(
    "SELECT DATABASE() AS database_name, VERSION() AS mysql_version"
  );
  return rows[0];
}
