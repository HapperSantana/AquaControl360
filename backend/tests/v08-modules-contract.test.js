import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("v0.8 inventory, maintenance and payroll routers are mounted", () => {
  const source = read("src/routes/index.js");
  assert.match(source, /import inventoryRoutes from "\.\/inventory\.routes\.js"/);
  assert.match(source, /import maintenanceRoutes from "\.\/maintenance\.routes\.js"/);
  assert.match(source, /import payrollRoutes from "\.\/payroll\.routes\.js"/);
  assert.match(source, /router\.use\("\/inventory", inventoryRoutes\)/);
  assert.match(source, /router\.use\("\/maintenance", maintenanceRoutes\)/);
  assert.match(source, /router\.use\("\/payroll", payrollRoutes\)/);
});

test("v0.8 inventory routes protect routes and use stock ledger", () => {
  const source = read("src/routes/inventory.routes.js");
  assert.match(source, /router\.use\(authenticate\)/);
  for (const permission of ["inventory.stock.read", "inventory.adjust", "suppliers.manage"]) assert.ok(source.includes(permission));
  assert.match(source, /inventory_movements/);
  assert.match(source, /beginTransaction\(\)/);
  assert.match(source, /writeAudit/);
});

test("v0.8 maintenance routes use existing maintenance tables and cost ledger", () => {
  const source = read("src/routes/maintenance.routes.js");
  assert.match(source, /router\.use\(authenticate\)/);
  for (const permission of ["maintenance.read", "maintenance.manage", "maintenance.costs.manage"]) assert.ok(source.includes(permission));
  for (const table of ["maintenance_orders", "maintenance_tasks", "maintenance_cost_items", "project_cost_entries"]) assert.ok(source.includes(table));
  assert.match(source, /statusTransitions/);
  assert.match(source, /beginTransaction\(\)/);
});

test("v0.8 payroll routes keep draft-review-approval-payment lifecycle", () => {
  const source = read("src/routes/payroll.routes.js");
  assert.match(source, /router\.use\(authenticate\)/);
  for (const permission of ["payroll.read", "payroll.manage", "payroll.approve", "labor_costs.allocate"]) assert.ok(source.includes(permission));
  for (const table of ["payroll_periods", "payroll_details", "attendance", "labor_cost_allocations", "project_cost_entries"]) assert.ok(source.includes(table));
  assert.match(source, /periodStatus !== "APPROVED"/);
  assert.match(source, /absenceDeductionEnabled/);
});

test("v0.8 migration is incremental and grants permissions to administrator", () => {
  const migration = read("migrations/005_inventory_maintenance_payroll_v0.8.sql");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS maintenance_cost_items/i);
  assert.match(migration, /INSERT IGNORE INTO permissions/i);
  assert.match(migration, /INSERT IGNORE INTO role_permissions/i);
  assert.match(migration, /WHERE r\.name = 'Administrador'/);
  assert.match(migration, /working_days_per_week/);
  assert.doesNotMatch(migration, /DROP TABLE/i);
});
