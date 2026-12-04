import { describe, expect, it } from "vitest";
import { formatDate, formatDateTime, formatMoney, toDateKey, formatMeters, isTestRecord, formatTime } from "./format.js";

describe("fechas", () => {
  it("no desplaza una fecha calendario YYYY-MM-DD", () => {
    expect(formatDate("2026-11-28")).toBe("28/11/2026");
  });
  it("interpreta DATE serializado con servidor en CST (06:00Z) como el mismo día", () => {
    expect(formatDate("2026-11-28T06:00:00.000Z")).toBe("28/11/2026");
  });
  it("interpreta DATE serializado con servidor en UTC (00:00Z) sin restar un día", () => {
    expect(toDateKey("2026-11-28T00:00:00.000Z")).toBe("2026-11-28");
  });
  it("convierte DATETIME a hora de la Ciudad de México", () => {
    expect(formatDateTime("2026-11-28T14:30:00.000Z")).toBe("28/11/2026 08:30");
  });
  it("respeta un datetime sin zona", () => {
    expect(formatDateTime("2026-11-28 07:15:00")).toBe("28/11/2026 07:15");
  });
  it("formatea horas HH:mm", () => {
    expect(formatTime("08:00:00")).toBe("08:00");
  });
  it("devuelve guion para vacíos", () => {
    expect(formatDate(null)).toBe("—");
  });
});

describe("números", () => {
  it("formatea moneda MXN", () => {
    expect(formatMoney("15000.00")).toBe("$15,000.00");
    expect(formatMoney(592.5)).toBe("$592.50");
  });
  it("formatea metros", () => {
    expect(formatMeters("10.00")).toBe("10 m");
  });
  it("detecta registros de prueba", () => {
    expect(isTestRecord("Cliente Prueba Integral AquaControl")).toBe(true);
    expect(isTestRecord("Agrícola del Norte")).toBe(false);
  });
});
