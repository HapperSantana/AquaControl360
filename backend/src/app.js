import fs from "node:fs";
import path from "node:path";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";
import apiRoutes from "./routes/index.js";

const app = express();
const allowedOrigins = env.CORS_ORIGIN.split(",").map((value) => value.trim()).filter(Boolean);

// Detrás de un balanceador (Clever Cloud, Nginx) la IP real del cliente llega en
// X-Forwarded-For. Sin esto, el límite de intentos de login se aplicaría a la IP
// del proxy y bloquearía a todos los usuarios a la vez.
const trustProxy = resolveTrustProxy();
if (trustProxy !== undefined) app.set("trust proxy", trustProxy);

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    // Permite herramientas locales como curl/Postman, que no envían Origin.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origen no permitido por CORS"));
  },
  credentials: true
}));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

app.use("/api", apiRoutes);
app.use("/api", (_req, res) => {
  res.status(404).json({ ok: false, message: "Endpoint no encontrado" });
});

const frontendDir = resolveFrontendDir();
if (frontendDir) {
  // Los archivos de /assets llevan hash en el nombre: se pueden cachear sin límite.
  app.use(express.static(frontendDir, {
    index: false,
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      }
    }
  }));
  // Cualquier otra ruta GET pertenece al enrutador de React.
  app.get("*", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(frontendDir, "index.html"));
  });
} else {
  app.get("/", (_req, res) => {
    res.json({ name: "AquaControl 360 API", version: "0.9.0" });
  });
}

app.use((_req, res) => {
  res.status(404).json({ ok: false, message: "Endpoint no encontrado" });
});

app.use((error, _req, res, _next) => {
  console.error(error);
  const status = Number.isInteger(error.status) ? error.status : 500;
  const message = env.NODE_ENV === "production"
    ? "Ocurrió un error interno"
    : error.message || "Error interno";
  res.status(status).json({ ok: false, message });
});

function resolveTrustProxy() {
  const cleverProxies = process.env.CC_REVERSE_PROXY_IPS;
  if (cleverProxies) {
    return ["loopback", ...cleverProxies.split(/[\s,]+/).filter(Boolean)];
  }
  const raw = env.TRUST_PROXY;
  if (!raw || raw === "false") return undefined;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw.split(",").map((value) => value.trim()).filter(Boolean);
}

function resolveFrontendDir() {
  if (!env.FRONTEND_DIST_DIR) return null;
  const directory = path.resolve(process.cwd(), env.FRONTEND_DIST_DIR);
  if (!fs.existsSync(path.join(directory, "index.html"))) {
    console.warn(`FRONTEND_DIST_DIR no contiene index.html (${directory}); solo se servirá la API.`);
    return null;
  }
  return directory;
}

export default app;
