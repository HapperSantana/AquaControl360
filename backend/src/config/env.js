import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DB_HOST: z.string().min(1, "DB_HOST es obligatorio"),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1, "DB_USER es obligatorio"),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string().min(1, "DB_NAME es obligatorio"),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET debe tener al menos 32 caracteres"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  STORAGE_DIR: z.string().default("./storage"),
  MAX_STUDY_IMAGE_MB: z.coerce.number().int().min(1).max(25).default(10),
  // Conexiones simultáneas a MySQL; los planes administrados pueden limitarlas.
  DB_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
  // Proxies de confianza (para obtener la IP real del cliente): "false", un número
  // de saltos o una lista de IPs/subredes separadas por comas. En Clever Cloud se
  // usa automáticamente CC_REVERSE_PROXY_IPS.
  TRUST_PROXY: z.string().trim().optional(),
  // Carpeta con el build del frontend (frontend/dist). Si se define, el backend
  // sirve la aplicación web en el mismo dominio que la API.
  FRONTEND_DIST_DIR: z.string().trim().optional()
});

// En Clever Cloud el add-on MySQL vinculado inyecta MYSQL_ADDON_*; se usan
// como respaldo cuando no se definen las variables DB_* explícitamente.
const addonFallbacks = {
  DB_HOST: "MYSQL_ADDON_HOST",
  DB_PORT: "MYSQL_ADDON_PORT",
  DB_USER: "MYSQL_ADDON_USER",
  DB_PASSWORD: "MYSQL_ADDON_PASSWORD",
  DB_NAME: "MYSQL_ADDON_DB"
};
const source = { ...process.env };
for (const [target, addonKey] of Object.entries(addonFallbacks)) {
  if (!source[target] && source[addonKey]) source[target] = source[addonKey];
}

const result = envSchema.safeParse(source);

if (!result.success) {
  console.error("Configuración inválida. Revisa el archivo .env:");
  for (const issue of result.error.issues) {
    console.error(`- ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = result.data;
