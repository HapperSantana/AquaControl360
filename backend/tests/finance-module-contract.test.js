import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("finance router is mounted under /api/finance", () => {
  const source = read("src/routes/index.js");
  assert.match(source, /import financeRoutes from "\.\/finance\.routes\.js"/);
  assert.match(source, /router\.use\("\/finance", financeRoutes\)/);
});

test("finance routes require JWT authentication and granular permissions", () => {
  const source = read("src/routes/finance.routes.js");
  assert.match(source, /router\.use\(authenticate\)/);
  for (const permission of [
    "finance.dashboard.read", "finance.projects.read", "finance.budgets.manage", "finance.costs.manage",
    "finance.payables.read", "finance.payables.manage", "finance.receivables.read", "finance.receivables.manage",
    "finance.collections.read", "finance.collections.manage", "finance.customer_invoices.read",
    "finance.customer_invoices.manage", "finance.cashflow.read"
  ]) assert.ok(source.includes(permission), `Falta permiso ${permission}`);
});

test("finance routes reuse the approved shared cost ledger and existing financial entities", () => {
  const source = read("src/routes/finance.routes.js");
  for (const table of ["project_cost_entries", "project_budgets", "project_budget_lines", "supplier_invoices", "supplier_invoice_lines", "supplier_invoice_payments", "manual_expenses", "manual_expense_payments", "customer_receivables", "customer_payments", "customer_payment_allocations", "customer_invoices", "payroll_details"]) {
    assert.ok(source.includes(table), `No se encontró el uso de ${table}`);
  }
  assert.match(source, /Factura de proveedor registrada; no se generó un costo duplicado/);
});

test("finance writes use transactions and audit trails for multi-row accounting movements", () => {
  const source = read("src/routes/finance.routes.js");
  assert.ok((source.match(/beginTransaction\(\)/g) || []).length >= 7);
  assert.match(source, /writeAudit/);
  assert.match(source, /rollback\(\)/);
});

test("supplier payments and receivable allocations enforce outstanding balances", () => {
  const source = read("src/routes/finance.routes.js");
  assert.match(source, /El pago excede el saldo pendiente de la factura/);
  assert.match(source, /La aplicación excede el saldo pendiente de la cuenta por cobrar/);
  assert.match(source, /La aplicación excede el saldo no aplicado del cobro/);
});

test("budget approvals supersede the previous approved version and lock approved budgets", () => {
  const source = read("src/routes/finance.routes.js");
  assert.match(source, /UPDATE project_budgets SET status = 'SUPERSEDED'/);
  assert.match(source, /Solo se pueden editar presupuestos en DRAFT/);
});

test("customer invoice route records CFDI metadata but does not issue a tax document", () => {
  const source = read("src/routes/finance.routes.js");
  assert.match(source, /El CFDI debe emitirse mediante el proceso fiscal autorizado/);
  assert.match(source, /el sistema no emitió el comprobante/);
});

test("finance migration is incremental, idempotent and assigns permissions to administrator", () => {
  const source = read("migrations/006_finance_module_v0.9.sql");
  assert.match(source, /CREATE TABLE IF NOT EXISTS manual_expense_payments/i);
  assert.match(source, /INSERT IGNORE INTO permissions/i);
  assert.match(source, /INSERT IGNORE INTO role_permissions/i);
  assert.match(source, /WHERE r\.name = 'Administrador'/);
  assert.doesNotMatch(source, /DROP TABLE/i);
  assert.doesNotMatch(source, /DELETE FROM/i);
});

test("incremental allocations to the same receivable update the unique payment-receivable row", () => {
  const source = read("src/routes/finance.routes.js");
  assert.match(source, /SELECT id, amount_applied AS amountApplied FROM customer_payment_allocations WHERE customer_payment_id = \? AND receivable_id = \? LIMIT 1 FOR UPDATE/);
  assert.match(source, /UPDATE customer_payment_allocations SET amount_applied = amount_applied \+ \?/);
});
