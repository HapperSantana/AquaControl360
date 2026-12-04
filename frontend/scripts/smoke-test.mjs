#!/usr/bin/env node
/**
 * Prueba de humo contra la API real (solo lectura).
 * - Inicia sesión, consulta todos los endpoints que usa el frontend y verifica
 *   las propiedades que la interfaz consume.
 * - Comprueba los valores del escenario de prueba integral (proyecto ID 2).
 * - Envía cuerpos inválidos para confirmar que el backend responde 400 sin escribir.
 * No modifica datos. No imprime el token ni la contraseña.
 *
 * Credenciales: variables AC_EMAIL y AC_PASSWORD, o el archivo
 * frontend/.env.smoke.local (ignorado por git) con esas dos líneas.
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(root, ".env.smoke.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const viteEnv = existsSync(join(root, ".env")) ? readFileSync(join(root, ".env"), "utf8") : "";
const API = (process.env.VITE_API_URL || viteEnv.match(/VITE_API_URL=(.*)/)?.[1] || "http://localhost:4000/api").trim().replace(/\/+$/, "");
const AC_EMAIL = process.env.AC_EMAIL || process.env.AC_MAIL;
const { AC_PASSWORD } = process.env;
const PROJECT_ID = Number(process.env.AC_PROJECT_ID || 2);

let passed = 0;
let failed = 0;
let skipped = 0;
const failures = [];
const ok = (name) => { passed += 1; console.log(`  ✔ ${name}`); };
const fail = (name, detail) => { failed += 1; failures.push(`${name}: ${detail}`); console.log(`  ✘ ${name} — ${detail}`); };
const skip = (name, why) => { skipped += 1; console.log(`  – ${name} (omitido: ${why})`); };
const close = (a, b, tol = 0.01) => Math.abs(Number(a) - Number(b)) <= tol;

let token = null;
let permissions = new Set();
async function call(method, path, body, { auth = true } = {}) {
  const headers = { Accept: "application/json", Origin: "http://localhost:5173" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, cors: res.headers.get("access-control-allow-origin") };
}

async function check(name, permission, path, keys = [], extra) {
  if (permission && !permissions.has(permission)) return skip(name, `sin permiso ${permission}`);
  try {
    const r = await call("GET", path);
    if (r.status !== 200 || !r.json?.ok) return fail(name, `HTTP ${r.status} ${r.json?.message || ""}`);
    const missing = keys.filter((k) => !(k in r.json));
    if (missing.length) return fail(name, `faltan propiedades: ${missing.join(", ")}`);
    if (extra) {
      const problem = await extra(r.json);
      if (problem) return fail(name, problem);
    }
    ok(name);
    return r.json;
  } catch (error) {
    fail(name, error.message);
  }
  return null;
}

function rowKeys(list, keys) {
  if (!Array.isArray(list)) return "la respuesta no es una lista";
  if (!list.length) return null;
  const missing = keys.filter((k) => !(k in list[0]));
  return missing.length ? `faltan columnas: ${missing.join(", ")}` : null;
}

async function main() {
  console.log(`API: ${API}`);
  console.log("\n1. Conectividad y CORS");
  const health = await call("GET", "/health", undefined, { auth: false });
  health.status === 200 ? ok("GET /health") : fail("GET /health", `HTTP ${health.status}`);
  health.cors === "http://localhost:5173" ? ok("CORS permite http://localhost:5173") : fail("CORS", `access-control-allow-origin=${health.cors}`);

  console.log("\n2. Autenticación");
  const noToken = await call("GET", "/projects", undefined, { auth: false });
  noToken.status === 401 ? ok("Ruta protegida sin token → 401") : fail("Ruta protegida sin token", `HTTP ${noToken.status}`);
  token = "token.invalido.prueba";
  const badToken = await call("GET", "/auth/me");
  badToken.status === 401 ? ok("Token inválido → 401 (sesión expirada en la UI)") : fail("Token inválido", `HTTP ${badToken.status}`);
  token = null;
  const badLogin = await call("POST", "/auth/login", { email: "no-es-correo", password: "" }, { auth: false });
  badLogin.status === 400 ? ok("Login con datos inválidos → 400 con errores de campo") : fail("Login inválido", `HTTP ${badLogin.status}`);

  if (!AC_EMAIL || !AC_PASSWORD) {
    console.log("\nSin credenciales (AC_EMAIL / AC_PASSWORD). Se omiten las pruebas autenticadas.");
    return summary();
  }
  const login = await call("POST", "/auth/login", { email: AC_EMAIL, password: AC_PASSWORD }, { auth: false });
  if (login.status !== 200 || !login.json?.token) {
    fail("POST /auth/login", `HTTP ${login.status} ${login.json?.message || ""}`);
    return summary();
  }
  token = login.json.token;
  permissions = new Set(login.json.user.permissions);
  ok(`POST /auth/login (rol: ${login.json.user.role}, ${permissions.size} permisos)`);
  await check("GET /auth/me", null, "/auth/me", ["user"], (j) => (Array.isArray(j.user.permissions) ? null : "user.permissions no es lista"));

  console.log("\n3. Comercial");
  await check("Clientes", "customers.read", "/customers?pageSize=5&isActive=all", ["customers", "pagination"], (j) => rowKeys(j.customers, ["id", "businessName", "customerType", "isActive", "projectsCount", "contactsCount"]));
  await check("Prospectos", "prospects.manage", "/prospects?pageSize=5", ["prospects", "pagination"]);
  const services = await check("Servicios", "services.read", "/services?pageSize=5&isActive=all", ["services", "pagination"], (j) => rowKeys(j.services, ["id", "code", "name", "defaultUnit", "currentUnitPrice", "rateCount", "isActive"]));
  if (services?.services?.[0]) await check("Tarifas de servicio", "services.read", `/services/${services.services[0].id}/rates`, ["rates", "service"]);
  const quotations = await check("Cotizaciones", "quotations.read", "/quotations?pageSize=5", ["quotations", "pagination"], (j) => rowKeys(j.quotations, ["id", "quotationNumber", "customerName", "status", "totalAmount"]));
  if (quotations?.quotations?.[0]) await check("Detalle de cotización", "quotations.read", `/quotations/${quotations.quotations[0].id}`, ["quotation"], (j) => rowKeys(j.quotation.items, ["description", "quantity", "unit", "unitPrice", "lineTotal"]));

  console.log("\n4. Proyectos y pozos (escenario de prueba)");
  await check("Listado de proyectos", "projects.read", "/projects?pageSize=5", ["projects", "pagination"], (j) => rowKeys(j.projects, ["id", "projectCode", "name", "customerName", "status", "contractedAmount", "wellsCount", "workOrdersCount"]));
  const project = await check(`Proyecto ${PROJECT_ID}`, "projects.read", `/projects/${PROJECT_ID}`, ["project"], (j) => {
    const p = j.project;
    if (p.projectCode !== "PRJ-2026-000002") return `código ${p.projectCode}`;
    if (p.status !== "IN_PROGRESS") return `estado ${p.status}`;
    if (!close(p.contractedAmount, 15000)) return `importe ${p.contractedAmount}`;
    if (!/Prueba Integral/i.test(p.customerName)) return `cliente ${p.customerName}`;
    return rowKeys(p.workOrders, ["workOrderNumber", "status", "serviceName"]);
  });
  await check("Pozos del proyecto", "projects.read", `/projects/${PROJECT_ID}/wells`, ["wells"], (j) => {
    const w = j.wells.find((x) => x.id === 2);
    if (!w) return "pozo ID 2 no encontrado";
    if (w.wellCode !== "POZO-01" || w.status !== "DRILLING" || !close(w.actualDepthM, 10)) return `pozo ${w.wellCode} ${w.status} ${w.actualDepthM} m`;
    return null;
  });
  await check("Expediente de pozo 2", "projects.read", "/wells/2", ["well"], (j) => (j.well.projectCode ? null : "sin projectCode"));
  if (project) console.log(`    Contratos del proyecto: ${project.project.contracts.length}`);

  console.log("\n5. Operaciones");
  await check("Órdenes de trabajo", "operations.read", `/operations/projects/${PROJECT_ID}/work-orders`, ["workOrders"], (j) => {
    const wo = j.workOrders.find((x) => x.id === 2);
    if (!wo) return "OT ID 2 no encontrada";
    return wo.workOrderNumber === "OT-2026-000002" && wo.status === "IN_PROGRESS" ? null : `${wo.workOrderNumber} ${wo.status}`;
  });
  await check("Asignaciones", "operations.read", `/operations/projects/${PROJECT_ID}/assignments`, ["machineryAssignments", "employeeAssignments"], (j) => {
    if (!j.machineryAssignments.some((a) => a.machineryId === 2)) return "maquinaria ID 2 no asignada";
    if (!j.employeeAssignments.some((a) => a.employeeId === 4)) return "empleado ID 4 no asignado";
    return null;
  });
  await check("Maquinaria", "machinery.read", "/operations/machinery", ["machinery"], (j) => (j.machinery.some((m) => m.assetCode === "RIG-TEST-INT-02") ? null : "RIG-TEST-INT-02 no encontrada"));
  await check("Empleados", "operations.read", "/operations/employees?status=ALL", ["employees"], (j) => (j.employees.some((e) => e.id === 4) ? null : "empleado ID 4 no encontrado"));
  await check("Métodos de perforación", "operations.read", "/operations/drilling-methods", ["methods"]);
  const logs = await check("Bitácoras", "drilling_logs.read", `/operations/projects/${PROJECT_ID}/drilling-logs`, ["drillingLogs"], (j) => {
    const l = j.drillingLogs.find((x) => x.id === 2);
    if (!l) return "bitácora ID 2 no encontrada";
    if (!close(l.metersDrilled, 10) || !close(l.effectiveHours, 8) || !close(l.downtimeHours, 1)) return `m=${l.metersDrilled} h=${l.effectiveHours} inact=${l.downtimeHours}`;
    return null;
  });
  if (logs) console.log(`    Formato de fechas recibido: logDate=${JSON.stringify(logs.drillingLogs[0]?.logDate)} createdAt=${JSON.stringify(logs.drillingLogs[0]?.createdAt)}`);
  await check("Incidentes de la bitácora 2", "drilling_logs.read", "/operations/drilling-logs/2/incidents", ["incidents"], (j) => {
    const i = j.incidents.find((x) => x.id === 2);
    if (!i) return "incidente ID 2 no encontrado";
    const hours = (new Date(i.endedAt) - new Date(i.startedAt)) / 3600000;
    return close(hours, 1) ? null : `duración ${hours} h`;
  });
  await check("Consumos de inventario", "inventory.read", `/operations/projects/${PROJECT_ID}/inventory-consumptions`, ["consumptions"]);
  await check("Resumen operativo", "costs.read", `/operations/projects/${PROJECT_ID}/summary`, ["summary"]);
  await check("Productividad", "operations.read", `/operations/projects/${PROJECT_ID}/productivity`, ["summary", "byDay", "byWell", "byMachinery", "fuelByMachinery", "costsByCategory", "metricNotes"], (j) => {
    const s = j.summary;
    const problems = [];
    if (!close(s.metersDrilled, 10)) problems.push(`metros ${s.metersDrilled}`);
    if (!close(s.effectiveHours, 8)) problems.push(`horas ${s.effectiveHours}`);
    if (!close(s.downtimeHours, 1)) problems.push(`inactividad ${s.downtimeHours}`);
    if (!close(s.recognizedCosts, 592.5)) problems.push(`costos ${s.recognizedCosts}`);
    if (!close(s.costPerDrilledMeter, 59.25)) problems.push(`costo/m ${s.costPerDrilledMeter}`);
    if (!close(s.fuelCost, 500)) problems.push(`combustible ${s.fuelCost}`);
    return problems.length ? problems.join(", ") : null;
  });

  console.log("\n6. Inventario");
  await check("Productos y existencias", "inventory.stock.read", "/inventory/products", ["products"], (j) => {
    const fuel = j.products.find((p) => p.productType === "FUEL" && close(p.currentStock, 140));
    const fluid = j.products.find((p) => p.productType === "DRILLING_FLUID" && close(p.currentStock, 82.5));
    if (!fuel) return "no se encontró diésel con 140 L";
    if (!fluid) return "no se encontró fluido con 82.5";
    return rowKeys(j.products, ["sku", "unitOfMeasure", "minimumStock", "averageCost", "stockStatus"]);
  });
  await check("Stock bajo", "inventory.stock.read", "/inventory/products/low-stock", ["products"]);
  await check("Proveedores", "inventory.stock.read", "/inventory/suppliers", ["suppliers"]);
  await check("Productos operativos (FUEL)", "inventory.read", "/operations/inventory/products?type=FUEL", ["products"]);

  console.log("\n7. Finanzas");
  await check("Dashboard financiero", "finance.dashboard.read", "/finance/dashboard", ["kpis", "period"]);
  await check("Resumen financiero del proyecto", "finance.projects.read", `/finance/projects/${PROJECT_ID}/summary`, ["summary", "costsByCategory"], (j) => {
    const s = j.summary;
    const problems = [];
    if (!close(s.recognizedCosts, 592.5)) problems.push(`costos ${s.recognizedCosts}`);
    if (!close(s.collectionsApplied, 2000)) problems.push(`cobros aplicados ${s.collectionsApplied}`);
    if (!close(s.receivablesOutstanding, 3000)) problems.push(`por cobrar ${s.receivablesOutstanding}`);
    if (!close(s.costPerDrilledMeter, 59.25)) problems.push(`costo/m ${s.costPerDrilledMeter}`);
    if (!close(s.projectedProfit, 14407.5)) problems.push(`utilidad ${s.projectedProfit}`);
    if (!close(s.projectedMarginPercent, 96.05)) problems.push(`margen ${s.projectedMarginPercent}`);
    const fluids = j.costsByCategory.find((c) => c.categoryCode === "DRILLING_FLUIDS");
    if (!fluids || !close(fluids.amount, 92.5)) problems.push(`fluidos ${fluids?.amount}`);
    return problems.length ? problems.join(", ") : null;
  });
  await check("Costos del proyecto", "finance.projects.read", `/finance/projects/${PROJECT_ID}/costs`, ["costs"]);
  await check("Gastos del proyecto", "finance.projects.read", `/finance/projects/${PROJECT_ID}/expenses`, ["expenses"]);
  await check("Presupuestos", "finance.projects.read", `/finance/projects/${PROJECT_ID}/budgets`, ["budgets"]);
  await check("Cuentas por cobrar", "finance.receivables.read", `/finance/receivables?projectId=${PROJECT_ID}`, ["receivables"], (j) => rowKeys(j.receivables, ["outstanding", "applied", "collectionPriority", "projectCode"]));
  await check("Cobros", "finance.collections.read", "/finance/customer-payments", ["payments"]);
  await check("Cuentas por pagar", "finance.payables.read", "/finance/payables/invoices?pageSize=5", ["invoices", "pagination"]);
  await check("Flujo de efectivo", "finance.cashflow.read", "/finance/cash-flow", ["totals", "movements", "period"]);
  await check("Solicitudes de factura", "finance.customer_invoices.read", "/finance/customer-invoices", ["customerInvoices"]);

  console.log("\n8. Configuración");
  await check("Usuarios", "users.manage", "/users", ["users"], (j) => (j.users.some((u) => "password_hash" in u) ? "expone password_hash" : null));
  await check("Roles", "users.manage", "/roles", ["roles"]);

  console.log("\n9. Validación del backend (sin escritura)");
  const probes = [
    ["POST /customers con cuerpo vacío", "customers.create", "POST", "/customers", {}, 400],
    ["POST bitácora con cuerpo vacío", "drilling_logs.create", "POST", `/operations/projects/${PROJECT_ID}/drilling-logs`, {}, 400],
    ["POST combustible sin litros", "fuel.manage", "POST", `/operations/projects/${PROJECT_ID}/fuel-issues`, { productId: 1 }, 400],
    ["POST cotización sin conceptos", "quotations.create", "POST", "/quotations", { customerId: 1, items: [] }, 400],
    ["PATCH estado de proyecto inexistente", "projects.update", "PATCH", "/projects/999999999/status", { status: "PLANNED" }, 404],
    ["GET proyecto inexistente", "projects.read", "GET", "/projects/999999999", undefined, 404]
  ];
  for (const [name, permission, method, path, body, expected] of probes) {
    if (!permissions.has(permission)) { skip(name, `sin permiso ${permission}`); continue; }
    const r = await call(method, path, body);
    r.status === expected ? ok(`${name} → ${expected}${r.json?.errors?.fieldErrors ? ` (${Object.keys(r.json.errors.fieldErrors).length} campos)` : ""}`) : fail(name, `esperado ${expected}, recibido ${r.status}`);
  }
  return summary();
}

function summary() {
  console.log(`\nResultado: ${passed} correctas, ${failed} fallidas, ${skipped} omitidas.`);
  if (failures.length) { console.log("Fallas:"); failures.forEach((f) => console.log(`  - ${f}`)); }
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
