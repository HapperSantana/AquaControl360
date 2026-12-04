/**
 * Cliente HTTP centralizado para la API de AquaControl 360.
 * - Adjunta el token Bearer cuando existe sesión.
 * - Normaliza errores ({ ok:false, message, errors }) en ApiError.
 * - Notifica sesiones expiradas (401) mediante un evento global.
 * El token nunca se escribe en consola ni en mensajes de error.
 */

const RAW_BASE = import.meta.env.VITE_API_URL || "http://localhost:4000/api";
export const API_BASE_URL = RAW_BASE.replace(/\/+$/, "");

const TOKEN_KEY = "ac360.session";
export const SESSION_EXPIRED_EVENT = "ac360:session-expired";

let memoryToken = null;

export function getToken() {
  if (memoryToken) return memoryToken;
  try {
    memoryToken = sessionStorage.getItem(TOKEN_KEY);
  } catch {
    memoryToken = null;
  }
  return memoryToken;
}

export function setToken(token) {
  memoryToken = token || null;
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* almacenamiento no disponible: la sesión vive solo en memoria */
  }
}

export class ApiError extends Error {
  constructor(status, body) {
    const message = body?.message || defaultMessage(status);
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body || {};
    this.fieldErrors = body?.errors?.fieldErrors || {};
    this.formErrors = body?.errors?.formErrors || [];
  }
}

export function defaultMessage(status) {
  switch (status) {
    case 0: return "No fue posible conectar con el servidor. Verifica tu conexión o que la API esté en ejecución.";
    case 400: return "Los datos enviados no son válidos.";
    case 401: return "Tu sesión expiró. Inicia sesión nuevamente.";
    case 403: return "No tienes permiso para realizar esta operación.";
    case 404: return "El registro solicitado no existe.";
    case 409: return "La operación entra en conflicto con el estado actual del registro.";
    case 429: return "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
    default: return status >= 500 ? "Ocurrió un error interno en el servidor." : "Ocurrió un error inesperado.";
  }
}

function buildUrl(path, query) {
  // La base puede ser relativa ("/api", mismo dominio que el frontend); se
  // resuelve contra el origen actual para que new URL() no la rechace.
  const url = new URL(`${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`, window.location.origin);
  if (query) {
    Object.entries(query).forEach(([key, value]) => {
      if (value === undefined || value === null || value === "") return;
      url.searchParams.set(key, String(value));
    });
  }
  return url.toString();
}

export async function request(path, { method = "GET", body, query, auth = true, signal } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = auth ? getToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError(0, null);
  }

  let data = null;
  const text = await response.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = { message: undefined }; }
  }

  if (!response.ok || data?.ok === false) {
    const error = new ApiError(response.status, data);
    if (response.status === 401 && auth && token) {
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    }
    throw error;
  }
  return data;
}

export const api = {
  get: (path, query, options) => request(path, { ...options, method: "GET", query }),
  post: (path, body, options) => request(path, { ...options, method: "POST", body: body ?? {} }),
  put: (path, body, options) => request(path, { ...options, method: "PUT", body: body ?? {} }),
  patch: (path, body, options) => request(path, { ...options, method: "PATCH", body: body ?? {} }),
  delete: (path, options) => request(path, { ...options, method: "DELETE" })
};
