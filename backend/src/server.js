import app from "./app.js";
import { env } from "./config/env.js";
import { pool, verifyDatabaseConnection } from "./config/database.js";

let server;

async function start() {
  try {
    const dbInfo = await verifyDatabaseConnection();
    console.log(`MySQL conectado: ${dbInfo.database_name} | versión ${dbInfo.mysql_version}`);

    server = app.listen(env.PORT, () => {
      console.log(`AquaControl 360 API escuchando en http://localhost:${env.PORT}`);
      console.log(`Health check: http://localhost:${env.PORT}/api/health`);
    });
  } catch (error) {
    console.error("No fue posible iniciar el backend o conectar con MySQL:", error.message);
    await pool.end().catch(() => {});
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`\nRecibida señal ${signal}. Cerrando conexiones...`);
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

start();
