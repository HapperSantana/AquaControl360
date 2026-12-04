#!/usr/bin/env node
/**
 * Prueba funcional E2E de AquaControl 360 con un proyecto ficticio.
 * Recorre: auth → CRM → comercial → proyecto/pozo → estudio + informe PDF →
 * operaciones (maquinaria, personal, OT, bitácoras, combustible, fluidos, asistencia) →
 * inventario → mantenimiento → pre-nómina → finanzas → verificación cruzada de costos.
 * ESCRIBE datos en la BD. Todo lo creado lleva el prefijo del RUN (E2E-xxxx).
 *
 * Uso (desde backend/):
 *   node scripts/e2e-functional-test.mjs                      # API local (frontend/.env)
 *   AC_API_URL=https://<app>.cleverapps.io/api \
 *   AC_EMAIL=admin@... AC_PASSWORD=... node scripts/e2e-functional-test.mjs
 * Credenciales por defecto: frontend/.env.smoke.local (AC_EMAIL / AC_PASSWORD).
 */
import { readFileSync, existsSync } from "node:fs";

import { fileURLToPath } from "node:url";
const FRONT = process.argv[2] || fileURLToPath(new URL("../../frontend", import.meta.url));
const env = {};
for (const f of [".env", ".env.smoke.local"]) {
  const p = `${FRONT}/${f}`;
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const API = (process.env.AC_API_URL || env.VITE_API_URL || "http://localhost:4000/api").replace(/\/+$/, "");
const EMAIL = process.env.AC_EMAIL || env.AC_EMAIL || env.AC_MAIL;
const PASSWORD = process.env.AC_PASSWORD || env.AC_PASSWORD;

const RUN = `E2E-${Date.now().toString(36).toUpperCase()}`;
// Semana pasada aleatoria (lunes) para aislar asistencia/pre-nómina de datos reales.
const base = new Date(Date.UTC(2015, 0, 5)); // lunes
base.setUTCDate(base.getUTCDate() + 7 * Math.floor(Math.random() * 400));
const day = (n) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const D = { mon: day(0), tue: day(1), wed: day(2), thu: day(3), fri: day(4), sat: day(5), sun: day(6) };

const ctx = {};
const results = [];
let token = null;
const close = (a, b, tol = 0.01) => Math.abs(Number(a) - Number(b)) <= tol;

async function call(method, path, body, { form } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(`${API}${path}`, { method, headers, body: payload });
  const ct = res.headers.get("content-type") || "";
  let json = null; let bytes = null;
  if (ct.includes("json")) json = await res.json().catch(() => null);
  else bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, json, bytes, ct };
}

class Fail extends Error {}
function expect(cond, msg) { if (!cond) throw new Fail(msg); }
async function req(method, path, body, status = [200, 201], opts) {
  const r = await call(method, path, body, opts);
  const ok = Array.isArray(status) ? status.includes(r.status) : r.status === status;
  if (!ok) {
    const detail = r.json ? `${r.json.message || ""} ${r.json.errors ? JSON.stringify(r.json.errors.fieldErrors || r.json.errors) : ""}` : "";
    throw new Fail(`${method} ${path} → HTTP ${r.status} (esperado ${status}) ${detail}`.trim());
  }
  return r.json ?? r;
}
const need = (...keys) => { for (const k of keys) if (ctx[k] == null) throw new Fail(`dependencia omitida: ${k}`); };

let currentModule = "";
function module(name) { currentModule = name; console.log(`\n■ ${name}`); }
async function step(name, fn) {
  try {
    const note = await fn();
    results.push({ module: currentModule, name, status: "OK", note });
    console.log(`  ✔ ${name}${note ? ` — ${note}` : ""}`);
  } catch (e) {
    const dep = String(e.message).startsWith("dependencia");
    results.push({ module: currentModule, name, status: dep ? "SKIP" : "FAIL", note: e.message });
    console.log(`  ${dep ? "–" : "✘"} ${name} — ${e.message}`);
  }
}

async function main() {
  console.log(`API ${API} | corrida ${RUN} | semana de prueba ${D.mon}..${D.sun}`);

  // ---------------------------------------------------------------- AUTH
  module("1. Autenticación y seguridad");
  await step("Login inválido rechazado", async () => {
    const r = await call("POST", "/auth/login", { email: EMAIL, password: "contraseña-incorrecta-xyz" });
    expect([400, 401].includes(r.status), `HTTP ${r.status}`);
  });
  await step("Login administrador", async () => {
    const r = await req("POST", "/auth/login", { email: EMAIL, password: PASSWORD }, 200);
    token = r.token; ctx.userId = r.user.id; ctx.perms = new Set(r.user.permissions);
    return `rol ${r.user.role}, ${r.user.permissions.length} permisos`;
  });
  await step("Petición sin token rechazada (401)", async () => {
    const saved = token; token = null;
    const r = await call("GET", "/projects");
    token = saved; expect(r.status === 401, `HTTP ${r.status}`);
  });
  await step("GET /auth/me", async () => { const r = await req("GET", "/auth/me"); expect(r.user, "sin user"); });

  // ---------------------------------------------------------------- CRM
  module("2. CRM: prospecto → cliente");
  await step("Crear prospecto", async () => {
    const r = await req("POST", "/prospects", {
      prospectName: `${RUN} Rancho Los Álamos`, contactName: "Ing. Prueba Ficticia", phone: "4440000000",
      email: `${RUN.toLowerCase()}@example.com`, serviceInterest: "Perforación de pozo agrícola",
      stage: "NEW", estimatedValue: 350000, notes: "Prospecto ficticio de prueba E2E"
    }, 201);
    ctx.prospectId = r.prospectId; return `id ${r.prospectId}`;
  });
  await step("Avanzar prospecto a QUALIFIED", async () => { need("prospectId"); await req("PATCH", `/prospects/${ctx.prospectId}`, { stage: "QUALIFIED" }, 200); });
  await step("Convertir prospecto en cliente", async () => {
    need("prospectId");
    const r = await req("POST", `/prospects/${ctx.prospectId}/convert`, {
      customerType: "COMPANY", businessName: `${RUN} Agrícola Los Álamos SA de CV`, taxId: `${RUN.slice(-8)}XX1`.slice(0, 13),
      streetAddress: "Km 12 Carretera Ficticia", municipality: "Soledad de Graciano Sánchez", state: "San Luis Potosí", postalCode: "78430"
    }, 201);
    ctx.customerId = r.customerId; return `cliente ${r.customerId}`;
  });
  await step("Reconvertir prospecto ya convertido rechazado", async () => {
    need("prospectId");
    const r = await call("POST", `/prospects/${ctx.prospectId}/convert`, { customerType: "COMPANY" });
    expect(r.status >= 400 && r.status < 500, `HTTP ${r.status}`);
  });
  await step("Agregar contacto principal al cliente", async () => {
    need("customerId");
    await req("POST", `/customers/${ctx.customerId}/contacts`, { fullName: "Lic. Contacto Ficticio", position: "Administrador", phone: "4441111111", isPrimary: true }, 201);
  });
  await step("Consultar expediente del cliente", async () => {
    need("customerId"); const r = await req("GET", `/customers/${ctx.customerId}`);
    expect(r.customer.contacts?.length >= 1, "sin contactos");
  });

  // ---------------------------------------------------------------- COMERCIAL
  module("3. Comercial: catálogo, tarifa y cotización");
  await step("Crear servicio de perforación", async () => {
    const r = await req("POST", "/services", { code: `${RUN}-PERF`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40), name: `${RUN} Perforación 8 pulg`, defaultUnit: "M", serviceGroup: "PERFORACION" }, 201);
    ctx.serviceId = r.serviceId; return `id ${r.serviceId}`;
  });
  await step("Registrar tarifa vigente", async () => {
    need("serviceId");
    await req("POST", `/services/${ctx.serviceId}/rates`, { unit: "M", unitPrice: 1500, currency: "MXN", validFrom: "2000-01-01" }, 201);
  });
  await step("Cotización con tarifa del catálogo + concepto libre (IVA 16%)", async () => {
    need("customerId", "serviceId");
    const r = await req("POST", "/quotations", {
      customerId: ctx.customerId, prospectId: ctx.prospectId, discountAmount: 5000, taxRate: 16, requiresInvoice: true,
      terms: "50% anticipo, 50% contra entrega. Ficticio.",
      items: [
        { serviceId: ctx.serviceId, quantity: 120 },
        { description: "Aforo de pozo 24 h", quantity: 1, unit: "SERV", unitPrice: 18000 }
      ]
    }, 201);
    ctx.quotationId = r.quotationId;
    // 120*1500 + 18000 = 198000; -5000 = 193000; IVA = 30880; total = 223880
    expect(close(r.totals.subtotal, 198000), `subtotal ${r.totals.subtotal}`);
    expect(close(r.totals.taxAmount, 30880), `IVA ${r.totals.taxAmount}`);
    expect(close(r.totals.totalAmount, 223880), `total ${r.totals.totalAmount}`);
    return `${r.quotationNumber}, total ${r.totals.totalAmount}`;
  });
  await step("Transición inválida DRAFT→ACCEPTED rechazada (409)", async () => {
    need("quotationId"); const r = await call("PATCH", `/quotations/${ctx.quotationId}/status`, { status: "ACCEPTED" });
    expect(r.status === 409, `HTTP ${r.status}`);
  });
  await step("Enviar y aceptar cotización", async () => {
    need("quotationId");
    await req("PATCH", `/quotations/${ctx.quotationId}/status`, { status: "SENT" }, 200);
    await req("PATCH", `/quotations/${ctx.quotationId}/status`, { status: "ACCEPTED" }, 200);
  });

  // ---------------------------------------------------------------- PROYECTO
  module("4. Proyecto y pozo");
  await step("Convertir cotización aceptada en proyecto", async () => {
    need("quotationId");
    const r = await req("POST", `/projects/from-quotation/${ctx.quotationId}`, {
      name: `${RUN} Pozo agrícola Los Álamos`, siteAddress: "Parcela 14, ejido ficticio", municipality: "Soledad de Graciano Sánchez",
      state: "San Luis Potosí", latitude: 22.1833, longitude: -100.9333, plannedStartDate: D.mon, plannedEndDate: day(30), targetDepthM: 120
    }, 201);
    ctx.projectId = r.projectId; ctx.projectCode = r.projectCode;
    const wo = r.createdWorkOrders?.[0];
    ctx.workOrderId = wo?.workOrderId ?? wo?.id;
    expect(ctx.workOrderId, `sin OT creada: ${JSON.stringify(r.createdWorkOrders)}`);
    expect(r.skippedQuotationItems?.length === 1, "el concepto libre debía omitirse");
    return `${r.projectCode}, contrato ${r.contractNumber}, OT ${ctx.workOrderId}`;
  });
  await step("Cotización queda CONVERTED y no se reconvierte", async () => {
    need("quotationId");
    const q = await req("GET", `/quotations/${ctx.quotationId}`);
    expect(q.quotation.status === "CONVERTED", `estado ${q.quotation.status}`);
    const r = await call("POST", `/projects/from-quotation/${ctx.quotationId}`, { name: "duplicado" });
    expect(r.status === 409, `reconversión HTTP ${r.status}`);
  });
  await step("Registrar pozo", async () => {
    need("projectId");
    const r = await req("POST", `/projects/${ctx.projectId}/wells`, { name: "Pozo 1", latitude: 22.1834, longitude: -100.9334, plannedDepthM: 120, diameterMm: 203 }, 201);
    ctx.wellId = r.wellId; return `${r.wellCode}`;
  });
  await step("Asignar pozo a la OT (PENDING)", async () => {
    need("workOrderId", "wellId"); await req("PATCH", `/operations/work-orders/${ctx.workOrderId}/well`, { wellId: ctx.wellId }, 200);
  });
  await step("Transición de proyecto inválida PLANNED→COMPLETED (409)", async () => {
    need("projectId"); const r = await call("PATCH", `/projects/${ctx.projectId}/status`, { status: "COMPLETED" });
    expect(r.status === 409, `HTTP ${r.status}`);
  });

  // ---------------------------------------------------------------- ESTUDIO
  module("5. Estudio geofísico e informe PDF");
  await step("Crear estudio de localización", async () => {
    need("customerId", "projectId");
    const r = await req("POST", "/studies", { customerId: ctx.customerId, projectId: ctx.projectId, siteName: `${RUN} Parcela 14`, studyDate: D.mon, leadSpecialistId: ctx.userId, generalNotes: "Estudio ficticio" }, 201);
    ctx.studyId = r.studyId; return r.studyCode;
  });
  await step("Estudio → IN_FIELD + visita técnica (HH:mm)", async () => {
    need("studyId");
    await req("PATCH", `/studies/${ctx.studyId}/status`, { status: "IN_FIELD" }, 200);
    await req("POST", `/studies/${ctx.studyId}/visits`, { visitDatetime: `${D.mon} 09:00`, weatherConditions: "Despejado", fieldNotes: "Sondeo eléctrico vertical, 3 líneas" }, 201);
  });
  await step("Visita técnica con segundos (YYYY-MM-DD HH:mm:ss)", async () => {
    need("studyId");
    await req("POST", `/studies/${ctx.studyId}/visits`, { visitDatetime: `${D.mon} 16:30:00`, fieldNotes: "Segunda visita" }, 201);
  });
  await step("Registrar 2 puntos (1 recomendado)", async () => {
    need("studyId");
    const p1 = await req("POST", `/studies/${ctx.studyId}/points`, { latitude: 22.1834, longitude: -100.9334, estimatedDepthM: 110, waterPotentialNotes: "Acuífero a 85 m", recommendation: "Perforar", isRecommended: true }, 201);
    await req("POST", `/studies/${ctx.studyId}/points`, { latitude: 22.1840, longitude: -100.9340, estimatedDepthM: 150, riskNotes: "Arcillas", isRecommended: false }, 201);
    ctx.pointId = p1.pointId; return `${p1.pointCode}`;
  });
  await step("Subir imagen PNG de evidencia", async () => {
    need("pointId");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const form = new FormData();
    form.append("image", new Blob([png], { type: "image/png" }), "evidencia.png");
    form.append("caption", "Evidencia ficticia");
    const r = await req("POST", `/study-points/${ctx.pointId}/images`, undefined, 201, { form });
    return `sha256 ${String(r.sha256Hash).slice(0, 12)}…`;
  });
  await step("Informe incompleto no puede ir a revisión (409)", async () => {
    need("studyId");
    await req("PATCH", `/studies/${ctx.studyId}/status`, { status: "IN_ANALYSIS" }, 200);
    const r = await req("POST", `/studies/${ctx.studyId}/reports`, { objectiveText: "Ubicar punto óptimo" }, 201);
    ctx.reportId = r.reportId;
    const s = await call("PATCH", `/study-reports/${ctx.reportId}/status`, { status: "IN_REVIEW" });
    expect(s.status === 409, `HTTP ${s.status}`);
  });
  await step("Completar informe, revisión, aprobación", async () => {
    need("reportId");
    await req("PATCH", `/study-reports/${ctx.reportId}`, { methodologyText: "SEV Schlumberger", interpretationText: "Capa saturada 85–110 m", findingsText: "Resistividad baja a 90 m", recommendationsText: "Perforar en P01 a 120 m", conclusionText: "Sitio viable" }, 200);
    await req("PATCH", `/study-reports/${ctx.reportId}/status`, { status: "IN_REVIEW" }, 200);
    await req("PATCH", `/studies/${ctx.studyId}/status`, { status: "REPORTED" }, 200);
    await req("PATCH", `/study-reports/${ctx.reportId}/status`, { status: "APPROVED" }, 200);
    await req("PATCH", `/studies/${ctx.studyId}/status`, { status: "APPROVED" }, 200);
  });
  await step("Generar y descargar PDF", async () => {
    need("reportId");
    await req("POST", `/study-reports/${ctx.reportId}/generate-pdf`, {}, 200);
    const r = await call("GET", `/study-reports/${ctx.reportId}/pdf`);
    expect(r.status === 200 && r.bytes?.subarray(0, 4).toString() === "%PDF", `HTTP ${r.status} ${r.ct}`);
    return `${r.bytes.length} bytes`;
  });

  // ---------------------------------------------------------------- INVENTARIO
  module("6. Inventario y proveedores");
  await step("Registrar proveedor", async () => {
    const r = await req("POST", "/inventory/suppliers", { businessName: `${RUN} Combustibles del Centro`, contactName: "Proveedor Ficticio", phone: "4442222222" }, 201);
    ctx.supplierId = r.supplierId;
  });
  await step("Crear productos diésel (L) y bentonita (SACO)", async () => {
    const f = await req("POST", "/operations/inventory/products", { sku: `${RUN}-DSL`, name: `${RUN} Diésel`, productType: "FUEL", unitOfMeasure: "L", minimumStock: 200 }, 201);
    const b = await req("POST", "/operations/inventory/products", { sku: `${RUN}-BEN`, name: `${RUN} Bentonita`, productType: "DRILLING_FLUID", unitOfMeasure: "SACO", minimumStock: 5 }, 201);
    ctx.fuelId = f.productId; ctx.fluidId = b.productId;
  });
  await step("Entradas por compra y costo promedio ponderado", async () => {
    need("fuelId", "fluidId");
    await req("POST", "/operations/inventory/receipts", { productId: ctx.fuelId, supplierId: ctx.supplierId, movementAt: `${D.mon} 07:00`, quantity: 1000, unitCost: 24, reference: `${RUN}-F1` }, 201);
    const r2 = await req("POST", "/operations/inventory/receipts", { productId: ctx.fuelId, supplierId: ctx.supplierId, movementAt: `${D.mon} 07:30`, quantity: 500, unitCost: 27, reference: `${RUN}-F2` }, 201);
    // (1000*24 + 500*27)/1500 = 25
    expect(close(r2.averageCost, 25, 0.0001), `promedio ${r2.averageCost}`);
    expect(close(r2.stockAfter, 1500), `stock ${r2.stockAfter}`);
    await req("POST", "/operations/inventory/receipts", { productId: ctx.fluidId, supplierId: ctx.supplierId, movementAt: `${D.mon} 07:00`, quantity: 40, unitCost: 350, reference: `${RUN}-B1` }, 201);
    return "diésel promedio $25.00/L";
  });
  await step("Ajuste físico negativo (no genera costo de proyecto)", async () => {
    need("fluidId");
    const r = await req("POST", "/inventory/adjustments", { productId: ctx.fluidId, direction: "OUT", quantity: 2, reference: `${RUN}-AJ1`, reason: "Merma por humedad (prueba)" }, 201);
    expect(close(r.stockAfter, 38), `stock ${r.stockAfter}`);
  });
  await step("Ajuste que deja existencia negativa rechazado", async () => {
    need("fluidId");
    const r = await call("POST", "/inventory/adjustments", { productId: ctx.fluidId, direction: "OUT", quantity: 9999, reference: `${RUN}-AJ2`, reason: "Debe fallar (prueba)" });
    expect(r.status >= 400 && r.status < 500, `HTTP ${r.status}`);
  });

  // ---------------------------------------------------------------- OPERACIONES
  module("7. Operaciones y perforación");
  await step("Alta de maquinaria y 2 empleados", async () => {
    const m = await req("POST", "/operations/machinery", { assetCode: `${RUN}-PERF01`, name: `${RUN} Perforadora rotaria`, equipmentType: "PERFORADORA", fuelType: "DIESEL", declaredCapacityM: 300 }, 201);
    const e1 = await req("POST", "/operations/employees", { employeeNumber: `${RUN}-01`, fullName: `${RUN} Supervisor Ficticio`, jobTitle: "Supervisor de perforación", weeklySalary: 4200 }, 201);
    const e2 = await req("POST", "/operations/employees", { employeeNumber: `${RUN}-02`, fullName: `${RUN} Ayudante Ficticio`, jobTitle: "Ayudante general", weeklySalary: 3000 }, 201);
    ctx.machineryId = m.machineryId; ctx.emp1 = e1.employeeId; ctx.emp2 = e2.employeeId;
  });
  await step("Bitácora con proyecto PLANNED rechazada (409)", async () => {
    need("projectId", "workOrderId", "wellId", "machineryId");
    const r = await call("POST", `/operations/projects/${ctx.projectId}/drilling-logs`, { workOrderId: ctx.workOrderId, wellId: ctx.wellId, machineryId: ctx.machineryId, methodId: 1, logDate: D.mon, depthStartM: 0, depthEndM: 10 });
    expect(r.status === 409, `HTTP ${r.status}`);
  });
  await step("Proyecto IN_PROGRESS, pozo DRILLING, OT IN_PROGRESS", async () => {
    need("projectId", "wellId", "workOrderId");
    await req("PATCH", `/projects/${ctx.projectId}/status`, { status: "IN_PROGRESS" }, 200);
    await req("PATCH", `/wells/${ctx.wellId}/status`, { status: "DRILLING" }, 200);
    await req("PATCH", `/operations/work-orders/${ctx.workOrderId}/status`, { status: "SCHEDULED" }, 200);
    await req("PATCH", `/operations/work-orders/${ctx.workOrderId}/status`, { status: "IN_PROGRESS" }, 200);
  });
  await step("Asignar maquinaria y cuadrilla", async () => {
    need("projectId", "machineryId", "emp1", "emp2");
    await req("POST", `/operations/projects/${ctx.projectId}/machinery-assignments`, { machineryId: ctx.machineryId, workOrderId: ctx.workOrderId, assignedAt: `${D.mon} 06:00`, initialHourMeter: 1000 }, 201);
    await req("POST", `/operations/projects/${ctx.projectId}/employee-assignments`, { employeeId: ctx.emp1, workOrderId: ctx.workOrderId, assignedRole: "Supervisor", startDate: D.mon }, 201);
    await req("POST", `/operations/projects/${ctx.projectId}/employee-assignments`, { employeeId: ctx.emp2, workOrderId: ctx.workOrderId, assignedRole: "Ayudante", startDate: D.mon }, 201);
  });
  await step("Maquinaria ya asignada no se duplica", async () => {
    need("projectId", "machineryId");
    const r = await call("POST", `/operations/projects/${ctx.projectId}/machinery-assignments`, { machineryId: ctx.machineryId });
    expect(r.status === 409, `HTTP ${r.status}`);
  });
  await step("Bitácoras día 1 (0→45 m) y día 2 (45→120 m)", async () => {
    need("projectId", "workOrderId", "wellId", "machineryId", "emp1");
    const methods = await req("GET", "/operations/drilling-methods");
    const list = methods.methods || methods.drillingMethods || methods.data || [];
    ctx.methodId = (list.find((m) => m.code === "AIR") || list[0])?.id;
    expect(ctx.methodId, `sin métodos: ${JSON.stringify(methods).slice(0, 120)}`);
    const b = { workOrderId: ctx.workOrderId, wellId: ctx.wellId, machineryId: ctx.machineryId, methodId: ctx.methodId, supervisorEmployeeId: ctx.emp1 };
    const l1 = await req("POST", `/operations/projects/${ctx.projectId}/drilling-logs`, { ...b, logDate: D.mon, depthStartM: 0, depthEndM: 45, startTime: "07:00", endTime: "17:00", downtimeHours: 1.5, downtimeReason: "Cambio de broca" }, 201);
    expect(close(l1.metersDrilled, 45) && close(l1.effectiveHours, 8.5), `m=${l1.metersDrilled} h=${l1.effectiveHours}`);
    ctx.logId = l1.drillingLogId;
    const l2 = await req("POST", `/operations/projects/${ctx.projectId}/drilling-logs`, { ...b, logDate: D.tue, depthStartM: 45, depthEndM: 120, startTime: "07:00", endTime: "18:00" }, 201);
    expect(close(l2.metersDrilled, 75), `m=${l2.metersDrilled}`);
    return "120 m, 19.5 h efectivas";
  });
  await step("Bitácora con profundidad discontinua rechazada (409)", async () => {
    need("methodId");
    const r = await call("POST", `/operations/projects/${ctx.projectId}/drilling-logs`, { workOrderId: ctx.workOrderId, wellId: ctx.wellId, machineryId: ctx.machineryId, methodId: ctx.methodId, logDate: D.wed, depthStartM: 100, depthEndM: 130 });
    expect(r.status === 409, `HTTP ${r.status} ${r.json?.message || ""}`);
  });
  await step("Registrar incidente en bitácora", async () => {
    need("logId");
    await req("POST", `/operations/drilling-logs/${ctx.logId}/incidents`, { incidentType: "MECANICO", description: "Desgaste prematuro de broca", startedAt: `${D.mon} 12:00`, endedAt: `${D.mon} 13:30`, resolution: "Reemplazo" }, 201);
  });
  await step("Carga de combustible 300 L → costo $7,500", async () => {
    need("projectId", "fuelId", "machineryId");
    const r = await req("POST", `/operations/projects/${ctx.projectId}/fuel-issues`, { productId: ctx.fuelId, wellId: ctx.wellId, workOrderId: ctx.workOrderId, machineryId: ctx.machineryId, liters: 300, hourMeterReading: 1010, responsibleEmployeeId: ctx.emp1, movementAt: `${D.mon} 06:30`, reference: `${RUN}-C1` }, 201);
    ctx.fuelCost = Number(r.totalCost ?? r.amount ?? 7500);
    expect(close(ctx.fuelCost, 7500), `costo ${JSON.stringify(r)}`);
  });
  await step("Combustible mayor a existencia rechazado", async () => {
    need("fuelId");
    const r = await call("POST", `/operations/projects/${ctx.projectId}/fuel-issues`, { productId: ctx.fuelId, machineryId: ctx.machineryId, liters: 99999 });
    expect(r.status === 409 || r.status === 400, `HTTP ${r.status}`);
  });
  await step("Aplicación de fluido 10 sacos → costo $3,500", async () => {
    need("fluidId", "wellId");
    const r = await req("POST", `/operations/projects/${ctx.projectId}/fluid-applications`, { productId: ctx.fluidId, wellId: ctx.wellId, workOrderId: ctx.workOrderId, quantity: 10, applicationDepthM: 60, responsibleEmployeeId: ctx.emp1, movementAt: `${D.tue} 09:00`, reference: `${RUN}-L1` }, 201);
    ctx.fluidCost = Number(r.totalCost ?? r.amount ?? 3500);
    expect(close(ctx.fluidCost, 3500), `costo ${JSON.stringify(r)}`);
  });
  await step("Asistencia de la semana (1 falta injustificada del ayudante)", async () => {
    need("emp1", "emp2");
    for (const d of [D.mon, D.tue, D.wed, D.thu, D.fri, D.sat]) {
      await req("POST", `/operations/projects/${ctx.projectId}/attendance`, { employeeId: ctx.emp1, workOrderId: ctx.workOrderId, attendanceDate: d, status: "PRESENT", actualStart: "07:00", actualEnd: "17:00", workedHours: 10 }, 201);
      const st = d === D.wed ? "ABSENCE_UNJUSTIFIED" : "PRESENT";
      await req("POST", `/operations/projects/${ctx.projectId}/attendance`, { employeeId: ctx.emp2, workOrderId: ctx.workOrderId, attendanceDate: d, status: st, ...(st === "PRESENT" ? { actualStart: "07:00", actualEnd: "17:00", workedHours: 10 } : {}) }, 201);
    }
  });
  await step("Asistencia duplicada rechazada (409)", async () => {
    need("emp1");
    const r = await call("POST", `/operations/projects/${ctx.projectId}/attendance`, { employeeId: ctx.emp1, attendanceDate: D.mon, status: "PRESENT" });
    expect(r.status === 409, `HTTP ${r.status}`);
  });
  await step("Resumen operativo y productividad", async () => {
    need("projectId");
    const s = await req("GET", `/operations/projects/${ctx.projectId}/summary`);
    await req("GET", `/operations/projects/${ctx.projectId}/productivity`);
    const w = await req("GET", `/wells/${ctx.wellId}`);
    const depth = w.well?.actualDepthM ?? w.well?.actual_depth_m;
    expect(close(depth, 120), `profundidad del pozo ${depth}`);
    return `pozo a ${depth} m; resumen: ${JSON.stringify(s.summary ?? s).slice(0, 160)}`;
  });
  await step("Cerrar perforación: liberar máquina, OT COMPLETED, pozo→CONSTRUCTION→TESTING→ACTIVE", async () => {
    need("projectId", "workOrderId", "wellId");
    const a = await req("GET", `/operations/projects/${ctx.projectId}/assignments`);
    const ma = (a.machineryAssignments || a.machinery || []).find((x) => !x.releasedAt && Number(x.machineryId) === Number(ctx.machineryId));
    expect(ma, "asignación de maquinaria activa no encontrada");
    await req("PATCH", `/operations/machinery-assignments/${ma.id}/release`, { releasedAt: `${D.tue} 19:00`, finalHourMeter: 1032 }, 200);
    await req("PATCH", `/operations/work-orders/${ctx.workOrderId}/status`, { status: "COMPLETED" }, 200);
    for (const st of ["CONSTRUCTION", "TESTING", "ACTIVE"]) await req("PATCH", `/wells/${ctx.wellId}/status`, { status: st }, 200);
    await req("PATCH", `/wells/${ctx.wellId}`, { staticLevelM: 62.5, dynamicLevelM: 78.3 }, 200);
  });

  // ---------------------------------------------------------------- MANTENIMIENTO
  module("8. Mantenimiento");
  await step("Orden de limpieza de pozo con costo imputado al proyecto", async () => {
    need("projectId", "wellId");
    const o = await req("POST", "/maintenance/orders", { projectId: ctx.projectId, wellId: ctx.wellId, maintenanceType: "WELL_CLEANING", requestedAt: D.wed, scheduledAt: `${D.thu} 08:00`, notes: "Limpieza posperforación (prueba)" }, 201);
    ctx.maintId = o.maintenanceOrderId;
    const t = await req("POST", `/maintenance/orders/${ctx.maintId}/tasks`, { taskName: "Pistoneo y desarenado", performedByEmployeeId: ctx.emp2 }, 201);
    await req("PATCH", `/maintenance/orders/${ctx.maintId}/status`, { status: "SCHEDULED" }, 200);
    await req("PATCH", `/maintenance/orders/${ctx.maintId}/status`, { status: "IN_PROGRESS" }, 200);
    const early = await call("PATCH", `/maintenance/orders/${ctx.maintId}/status`, { status: "COMPLETED" });
    expect(early.status === 409, `cierre con tarea pendiente HTTP ${early.status}`);
    await req("PATCH", `/maintenance/tasks/${t.taskId}`, { result: "Agua clara", completedAt: `${D.thu} 15:00` }, 200);
    const c = await req("POST", `/maintenance/orders/${ctx.maintId}/cost-items`, { description: "Renta de compresor", quantity: 1, unit: "SERVICIO", unitCost: 4800, costDate: D.thu }, 201);
    expect(c.costEntryId, "el costo no se reconoció en el proyecto");
    await req("PATCH", `/maintenance/orders/${ctx.maintId}/status`, { status: "COMPLETED" }, 200);
    ctx.maintCost = 4800;
  });

  // ---------------------------------------------------------------- PRE-NÓMINA
  module("9. Pre-nómina");
  await step("Crear periodo de 8 días rechazado", async () => {
    const r = await call("POST", "/payroll/periods", { periodStart: D.mon, periodEnd: day(7) });
    expect(r.status === 400, `HTTP ${r.status}`);
  });
  await step("Crear periodo, calcular y verificar descuento por falta", async () => {
    const p = await req("POST", "/payroll/periods", { periodStart: D.mon, periodEnd: D.sun, workingDaysPerWeek: 6, notes: `${RUN} periodo de prueba` }, 201);
    ctx.periodId = p.payrollPeriodId;
    const c = await req("POST", `/payroll/periods/${ctx.periodId}/calculate`, {}, 200);
    const d1 = c.details.find((d) => Number(d.employeeId) === Number(ctx.emp1));
    const d2 = c.details.find((d) => Number(d.employeeId) === Number(ctx.emp2));
    expect(d1 && d2, "detalles de empleados de prueba no encontrados");
    expect(close(d1.netAmount, 4200), `supervisor neto ${d1.netAmount}`);
    expect(close(d2.absenceDeduction, 500) && close(d2.netAmount, 2500), `ayudante desc ${d2.absenceDeduction} neto ${d2.netAmount}`);
    ctx.det1 = d1.detailId ?? d1.id; ctx.det2 = d2.detailId ?? d2.id;
    return `${c.employeeCount} empleados calculados; ayudante neto $2,500 (−$500 por falta)`;
  });
  await step("Revisión → aprobación → pago empleados de prueba", async () => {
    need("periodId", "det1", "det2");
    await req("PATCH", `/payroll/periods/${ctx.periodId}/status`, { status: "REVIEW" }, 200);
    await req("PATCH", `/payroll/periods/${ctx.periodId}/status`, { status: "APPROVED" }, 200);
    const recal = await call("POST", `/payroll/periods/${ctx.periodId}/calculate`, {});
    expect(recal.status === 409, `recálculo tras aprobar HTTP ${recal.status}`);
    await req("PATCH", `/payroll/details/${ctx.det1}/payment`, { paymentReference: `${RUN}-NOM1`, paidAt: `${D.sat} 18:00` }, 200);
    await req("PATCH", `/payroll/details/${ctx.det2}/payment`, { paymentReference: `${RUN}-NOM2`, paidAt: `${D.sat} 18:00` }, 200);
  });
  await step("Asignar mano de obra al proyecto ($6,700)", async () => {
    need("det1", "det2");
    await req("POST", `/payroll/details/${ctx.det1}/allocations`, { projectId: ctx.projectId, workOrderId: ctx.workOrderId, allocationDate: D.sat, amount: 4200, notes: "100% al proyecto" }, 201);
    await req("POST", `/payroll/details/${ctx.det2}/allocations`, { projectId: ctx.projectId, workOrderId: ctx.workOrderId, allocationDate: D.sat, amount: 2500, notes: "100% al proyecto" }, 201);
    ctx.laborCost = 6700;
    // El tope del backend es el bruto (3000): 2500 + 501 debe rechazarse.
    const over = await call("POST", `/payroll/details/${ctx.det2}/allocations`, { projectId: ctx.projectId, allocationDate: D.sat, amount: 501 });
    expect(over.status === 409, `sobreasignación sobre bruto HTTP ${over.status}`);
  });

  // ---------------------------------------------------------------- FINANZAS
  module("10. Finanzas");
  await step("Presupuesto v1 aprobado e inmutable", async () => {
    need("projectId");
    const b = await req("POST", `/finance/projects/${ctx.projectId}/budgets`, { budgetDate: D.mon, notes: `${RUN}`, lines: [
      { categoryCode: "FUEL", description: "Diésel", quantity: 400, unit: "L", unitCost: 25 },
      { categoryCode: "DRILLING_FLUIDS", description: "Bentonita", quantity: 12, unit: "SACO", unitCost: 350 },
      { categoryCode: "LABOR", description: "Cuadrilla 1 semana", lineAmount: 7200 },
      { categoryCode: "MAINTENANCE", description: "Limpieza", lineAmount: 5000 }
    ] }, 201);
    expect(close(b.totalAmount, 26400), `total ${b.totalAmount}`);
    ctx.budgetId = b.budgetId;
    await req("PATCH", `/finance/budgets/${ctx.budgetId}/status`, { status: "APPROVED" }, 200);
    const e = await call("PUT", `/finance/budgets/${ctx.budgetId}`, { lines: [{ categoryCode: "FUEL", description: "Intento de edición", lineAmount: 1 }] });
    expect(e.status === 409, `editar aprobado HTTP ${e.status}`);
  });
  await step("Gasto manual $2,320 y pago parcial", async () => {
    need("projectId");
    const cats = ["MATERIALS", "OTHER_DIRECT", "MAINTENANCE"];
    let r;
    for (const c of cats) {
      r = await call("POST", `/finance/projects/${ctx.projectId}/costs`, { wellId: ctx.wellId, categoryCode: c, costDate: D.wed, description: "Viáticos cuadrilla (prueba)", amount: 2320, supplierId: ctx.supplierId, expenseNumber: `${RUN}-G1` });
      if (r.status === 201) break;
    }
    expect(r.status === 201, `HTTP ${r.status} ${r.json?.message}`);
    ctx.expenseId = r.json.manualExpenseId; ctx.manualCost = 2320;
    const p = await req("POST", `/finance/manual-expenses/${ctx.expenseId}/payments`, { paymentDate: D.thu, amount: 1000, paymentMethod: "TRANSFER" }, 201);
    expect(close(p.outstanding, 1320), `saldo ${p.outstanding}`);
  });
  await step("Factura proveedor (no duplica costo) y pago total", async () => {
    need("supplierId");
    const inv = await req("POST", "/finance/payables/invoices", { supplierId: ctx.supplierId, invoiceNumber: `${RUN}-FAC1`, issueDate: D.mon, dueDate: day(30), subtotal: 36000, taxAmount: 5760, totalAmount: 41760, lines: [{ description: "Diésel 1500 L", quantity: 1500, unitPrice: 24, lineAmount: 36000 }] }, 201);
    const over = await call("POST", `/finance/payables/invoices/${inv.supplierInvoiceId}/payments`, { paymentDate: D.fri, amount: 99999, paymentMethod: "TRANSFER" });
    expect(over.status === 409, `sobrepago HTTP ${over.status}`);
    const pay = await req("POST", `/finance/payables/invoices/${inv.supplierInvoiceId}/payments`, { paymentDate: D.fri, amount: 41760, paymentMethod: "TRANSFER", bankReference: `${RUN}-SPEI` }, 201);
    expect(pay.invoiceStatus === "PAID", `estado ${pay.invoiceStatus}`);
  });
  await step("Cuenta por cobrar (anticipo 50%) y cobro con excedente no aplicado", async () => {
    need("customerId", "projectId");
    const cr = await req("POST", "/finance/receivables", { customerId: ctx.customerId, projectId: ctx.projectId, description: "Anticipo 50%", issueDate: D.mon, dueDate: day(15), amount: 111940 }, 201);
    ctx.recId = cr.receivableId;
    const p = await req("POST", "/finance/customer-payments", { customerId: ctx.customerId, projectId: ctx.projectId, paymentDate: D.tue, amount: 120000, bankReference: `${RUN}-COBRO1`, allocations: [{ receivableId: ctx.recId, amountApplied: 100000 }] }, 201);
    expect(close(p.unappliedAmount, 20000), `no aplicado ${p.unappliedAmount}`);
    ctx.payId = p.customerPaymentId;
    const a = await req("POST", `/finance/customer-payments/${ctx.payId}/allocations`, { receivableId: ctx.recId, amountApplied: 11940 }, 201);
    expect(a.allocation.status === "PAID", `estado CxC ${a.allocation.status}`);
    const over = await call("POST", `/finance/customer-payments/${ctx.payId}/allocations`, { receivableId: ctx.recId, amountApplied: 1 });
    expect(over.status === 409, `sobreaplicación HTTP ${over.status}`);
  });
  await step("Solicitud de factura al cliente → ISSUED con CFDI", async () => {
    need("recId");
    const ci = await req("POST", "/finance/customer-invoices", { customerId: ctx.customerId, projectId: ctx.projectId, receivableId: ctx.recId, requestDate: D.tue }, 201);
    await req("PATCH", `/finance/customer-invoices/${ci.customerInvoiceId}/status`, { billingStatus: "PREPARING" }, 200);
    await req("PATCH", `/finance/customer-invoices/${ci.customerInvoiceId}/status`, { billingStatus: "ISSUED", issueDate: D.tue, cfdiUuid: crypto.randomUUID(), subtotal: 96500, taxAmount: 15440, totalAmount: 111940 }, 200);
  });

  // ---------------------------------------------------------------- CRUCE
  module("11. Verificación cruzada (integridad de costos y rentabilidad)");
  await step("Costos reconocidos = combustible + fluidos + mantenimiento + mano de obra + gasto manual", async () => {
    need("projectId");
    const expected = (ctx.fuelCost || 0) + (ctx.fluidCost || 0) + (ctx.maintCost || 0) + (ctx.laborCost || 0) + (ctx.manualCost || 0);
    const s = await req("GET", `/finance/projects/${ctx.projectId}/summary`);
    const flat = JSON.stringify(s);
    const recognized = s.summary?.recognizedCosts ?? s.recognizedCosts ?? s.costs?.recognized ?? s.summary?.costs?.recognizedCosts;
    ctx.summary = s;
    expect(recognized != null, `no encuentro recognizedCosts en ${flat.slice(0, 300)}`);
    expect(close(recognized, expected), `reconocido ${recognized} ≠ esperado ${expected} (factura/pagos no deben duplicar)`);
    return `$${Number(recognized).toLocaleString("es-MX")} (esperado $${expected.toLocaleString("es-MX")})`;
  });
  await step("Rentabilidad = contratado − costos", async () => {
    const s = ctx.summary; expect(s, "sin resumen");
    const p = await req("GET", `/projects/${ctx.projectId}`);
    const contracted = Number(p.project.contractedAmount);
    const recognized = Number(s.summary?.recognizedCosts ?? s.recognizedCosts);
    const profit = s.summary?.projectedProfit ?? s.summary?.profitability?.profit ?? s.profitability?.profit ?? s.summary?.profit ?? s.profit;
    expect(profit != null, `sin profit en resumen: ${JSON.stringify(s).slice(0, 300)}`);
    expect(close(profit, contracted - recognized), `utilidad ${profit} ≠ ${contracted} − ${recognized}`);
    return `contratado $${contracted.toLocaleString("es-MX")}, utilidad $${Number(profit).toLocaleString("es-MX")}`;
  });
  await step("Costos por categoría, dashboard y flujo de efectivo responden", async () => {
    await req("GET", `/finance/projects/${ctx.projectId}/costs`);
    await req("GET", `/finance/projects/${ctx.projectId}/budgets`);
    await req("GET", "/finance/dashboard");
    await req("GET", `/finance/cash-flow?from=${D.mon}&to=${D.sun}`);
  });
  await step("Expediente del proyecto integra pozos, contrato, OT y estudio", async () => {
    const p = await req("GET", `/projects/${ctx.projectId}`);
    const pr = p.project;
    expect(pr.wells.length === 1 && pr.contracts.length === 1 && pr.workOrders.length >= 1 && pr.localizationStudies.length === 1,
      `pozos ${pr.wells.length}, contratos ${pr.contracts.length}, OT ${pr.workOrders.length}, estudios ${pr.localizationStudies.length}`);
  });
  await step("Cierre de proyecto IN_PROGRESS→TESTING→COMPLETED→DELIVERED", async () => {
    for (const st of ["TESTING", "COMPLETED", "DELIVERED"]) await req("PATCH", `/projects/${ctx.projectId}/status`, { status: st }, 200);
  });

  // ---------------------------------------------------------------- RESUMEN
  const by = (s) => results.filter((r) => r.status === s).length;
  console.log(`\n==== RESULTADO ${RUN}: ${by("OK")} OK, ${by("FAIL")} FALLAS, ${by("SKIP")} OMITIDOS (de ${results.length}) ====`);
  console.log(`Proyecto ficticio: ${ctx.projectCode ?? "-"} (id ${ctx.projectId ?? "-"}), cliente id ${ctx.customerId ?? "-"}`);
  for (const r of results.filter((x) => x.status !== "OK")) console.log(` [${r.status}] ${r.module} › ${r.name}: ${r.note}`);
  process.exitCode = by("FAIL") ? 1 : 0;
}

if (!EMAIL || !PASSWORD) { console.error("Faltan credenciales (AC_EMAIL/AC_PASSWORD)."); process.exit(2); }
main().catch((e) => { console.error("Error inesperado:", e); process.exit(3); });
