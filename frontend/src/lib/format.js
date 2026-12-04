/**
 * Formatos de presentación para México.
 * Zona horaria: America/Mexico_City. Moneda: MXN. Fechas: DD/MM/AAAA.
 *
 * El backend (mysql2) serializa DATE/DATETIME como ISO-8601 en UTC usando la zona
 * del servidor. Para no desplazar días:
 *  - "YYYY-MM-DD" se interpreta como fecha calendario sin zona.
 *  - Un ISO de fecha pura a medianoche UTC (servidor en UTC) se toma literal.
 *  - Cualquier otro ISO se convierte a America/Mexico_City.
 */

export const TIME_ZONE = "America/Mexico_City";

const currencyFormatter = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateParts = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const timeParts = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MIDNIGHT_UTC = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.000)?Z$/;
const NAIVE_DATETIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/;

export function isBlank(value) {
  return value === null || value === undefined || value === "";
}

/** Devuelve "YYYY-MM-DD" (fecha calendario en México) a partir de lo que entregue la API. */
export function toDateKey(value) {
  if (isBlank(value)) return null;
  const text = String(value);
  if (DATE_ONLY.test(text)) return text;
  const midnight = text.match(ISO_MIDNIGHT_UTC);
  if (midnight) return midnight[1];
  const naive = text.match(NAIVE_DATETIME);
  if (naive) return naive[1];
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  return dateParts.format(date);
}

/** DD/MM/AAAA */
export function formatDate(value, fallback = "—") {
  const key = toDateKey(value);
  if (!key) return fallback;
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
}

/** DD/MM/AAAA HH:mm (hora de la Ciudad de México) */
export function formatDateTime(value, fallback = "—") {
  if (isBlank(value)) return fallback;
  const text = String(value);
  const naive = text.match(NAIVE_DATETIME);
  if (naive) {
    const [y, m, d] = naive[1].split("-");
    return `${d}/${m}/${y} ${naive[2]}:${naive[3]}`;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return fallback;
  const [y, m, d] = dateParts.format(date).split("-");
  return `${d}/${m}/${y} ${timeParts.format(date)}`;
}

/** Hora "HH:mm" a partir de "HH:mm:ss". */
export function formatTime(value, fallback = "—") {
  if (isBlank(value)) return fallback;
  const match = String(value).match(/^(\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : fallback;
}

/** Valor para <input type="datetime-local"> en hora de México. */
export function toDateTimeInput(value) {
  if (isBlank(value)) return "";
  const text = String(value);
  const naive = text.match(NAIVE_DATETIME);
  if (naive) return `${naive[1]}T${naive[2]}:${naive[3]}`;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return "";
  return `${dateParts.format(date)}T${timeParts.format(date)}`;
}

export function todayKey() {
  return dateParts.format(new Date());
}

export function nowDateTimeInput() {
  const now = new Date();
  return `${dateParts.format(now)}T${timeParts.format(now)}`;
}

export function toNumber(value) {
  if (isBlank(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function formatMoney(value, fallback = "—") {
  const number = toNumber(value);
  return number === null ? fallback : currencyFormatter.format(number);
}

export function formatNumber(value, decimals = 2, fallback = "—") {
  const number = toNumber(value);
  if (number === null) return fallback;
  return new Intl.NumberFormat("es-MX", { minimumFractionDigits: 0, maximumFractionDigits: decimals }).format(number);
}

export function formatMeters(value, fallback = "—") {
  const number = toNumber(value);
  return number === null ? fallback : `${formatNumber(number, 2)} m`;
}

export function formatLiters(value, fallback = "—") {
  const number = toNumber(value);
  return number === null ? fallback : `${formatNumber(number, 2)} L`;
}

export function formatHours(value, fallback = "—") {
  const number = toNumber(value);
  return number === null ? fallback : `${formatNumber(number, 2)} h`;
}

export function formatPercent(value, fallback = "—") {
  const number = toNumber(value);
  return number === null ? fallback : `${formatNumber(number, 2)} %`;
}

export function formatQuantity(value, unit, fallback = "—") {
  const number = toNumber(value);
  if (number === null) return fallback;
  return unit ? `${formatNumber(number, 3)} ${unit}` : formatNumber(number, 3);
}

/** Redondeo monetario a centavos (para vistas previas; el backend es la autoridad). */
export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/** Marca registros cuyo nombre indica que son de demostración/prueba. */
export function isTestRecord(...texts) {
  return texts.some((text) => typeof text === "string" && /\b(prueba|test)\b/i.test(text));
}

export function monthKey(value) {
  const key = toDateKey(value);
  return key ? key.slice(0, 7) : null;
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export function formatMonth(key) {
  if (!key) return "—";
  const [y, m] = key.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

export function formatShortDate(key) {
  const k = toDateKey(key);
  if (!k) return "—";
  const [, m, d] = k.split("-");
  return `${d}/${m}`;
}
