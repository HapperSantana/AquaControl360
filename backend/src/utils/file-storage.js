import path from "node:path";
import fs from "node:fs/promises";
import { env } from "../config/env.js";

export const storageRoot = path.resolve(process.cwd(), env.STORAGE_DIR);

export async function ensureStorageDirectory(relativeDirectory) {
  const absolute = resolveStoragePath(path.join(relativeDirectory, ".keep"));
  const directory = path.dirname(absolute);
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

export function resolveStoragePath(relativePath) {
  const normalized = String(relativePath || "").replaceAll("\\", "/");
  if (!normalized || path.isAbsolute(normalized)) {
    throw new Error("Ruta de almacenamiento inválida.");
  }
  const absolute = path.resolve(storageRoot, normalized);
  const relative = path.relative(storageRoot, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("La ruta solicitada está fuera del almacenamiento permitido.");
  }
  return absolute;
}

export async function removeStoredFile(relativePath) {
  if (!relativePath) return;
  const absolute = resolveStoragePath(relativePath);
  await fs.unlink(absolute).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}
