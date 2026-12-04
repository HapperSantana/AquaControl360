import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

test("CRM routers are registered in the API router", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/index.js"), "utf8");
  assert.match(source, /import customersRoutes from \"\.\/customers\.routes\.js\"/);
  assert.match(source, /import prospectsRoutes from \"\.\/prospects\.routes\.js\"/);
  assert.match(source, /router\.use\(\"\/customers\", customersRoutes\)/);
  assert.match(source, /router\.use\(\"\/prospects\", prospectsRoutes\)/);
});

test("CRM routes use the expected permissions and audit records", () => {
  const customers = fs.readFileSync(path.join(root, "src/routes/customers.routes.js"), "utf8");
  const prospects = fs.readFileSync(path.join(root, "src/routes/prospects.routes.js"), "utf8");
  assert.match(customers, /customers\.read/);
  assert.match(customers, /customers\.create/);
  assert.match(customers, /customers\.update/);
  assert.match(customers, /writeAudit/);
  assert.match(prospects, /prospects\.manage/);
  assert.match(prospects, /customers\.create/);
  assert.match(prospects, /CONVERTED/);
  assert.match(prospects, /writeAudit/);
});

test("CRM routes do not use hard deletes for customers", () => {
  const customers = fs.readFileSync(path.join(root, "src/routes/customers.routes.js"), "utf8");
  assert.doesNotMatch(customers, /DELETE FROM customers/i);
  assert.match(customers, /UPDATE customers SET is_active = \?/);
});
