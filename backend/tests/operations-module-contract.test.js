import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

test("operations router is registered under /api/operations", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/index.js"), "utf8");
  assert.match(source, /import operationsRoutes from "\.\/operations\.routes\.js"/);
  assert.match(source, /router\.use\("\/operations", operationsRoutes\)/);
});

test("operations routes enforce JWT permissions, transactions and audit", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/operations.routes.js"), "utf8");
  assert.match(source, /router\.use\(authenticate\)/);
  for (const permission of ["machinery.manage", "machinery.assign", "operations.work_orders.manage", "drilling_logs.create", "fuel.manage", "fluids.manage", "attendance.manage", "costs.read"]) {
    assert.ok(source.includes(permission), `missing permission ${permission}`);
  }
  assert.match(source, /beginTransaction\(\)/);
  assert.match(source, /writeAudit/);
  assert.match(source, /project_cost_entries/);
  assert.doesNotMatch(source, /DELETE FROM (machinery|employees|drilling_logs)/i);
});

test("operations routes use the pre-existing SOIL-MEX tables", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/operations.routes.js"), "utf8");
  for (const table of ["machinery", "drilling_methods", "employee_assignments", "machinery_assignments", "work_orders", "drilling_logs", "drilling_incidents", "inventory_products", "inventory_movements", "fuel_issues", "fluid_applications", "attendance", "project_cost_entries"]) {
    assert.ok(source.includes(table), `missing table reference ${table}`);
  }
});

test("operations migration is incremental and grants new permissions to administrator", () => {
  const migration = fs.readFileSync(path.join(root, "migrations/004_operations_drilling_module.sql"), "utf8");
  assert.match(migration, /INSERT IGNORE INTO permissions/);
  assert.match(migration, /INSERT IGNORE INTO role_permissions/);
  assert.match(migration, /WHERE r\.name = 'Administrador'/);
  assert.doesNotMatch(migration, /CREATE TABLE/i);
});
