import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { calculateQuotation } from "../src/utils/quotation-calculations.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

test("commercial routers are registered", () => {
  const source = fs.readFileSync(path.join(root, "src/routes/index.js"), "utf8");
  assert.match(source, /import servicesRoutes from "\.\/services\.routes\.js"/);
  assert.match(source, /import quotationsRoutes from "\.\/quotations\.routes\.js"/);
  assert.match(source, /router\.use\("\/services", servicesRoutes\)/);
  assert.match(source, /router\.use\("\/quotations", quotationsRoutes\)/);
});

test("commercial routes enforce permissions, authentication and audit", () => {
  const services = fs.readFileSync(path.join(root, "src/routes/services.routes.js"), "utf8");
  const quotations = fs.readFileSync(path.join(root, "src/routes/quotations.routes.js"), "utf8");
  assert.match(services, /router\.use\(authenticate\)/);
  assert.match(services, /services\.read/);
  assert.match(services, /services\.manage/);
  assert.match(services, /service_rates\.manage/);
  assert.match(services, /writeAudit/);
  assert.match(quotations, /quotations\.create/);
  assert.match(quotations, /quotations\.read/);
  assert.match(quotations, /quotations\.update/);
  assert.match(quotations, /quotations\.approve/);
  assert.match(quotations, /writeAudit/);
  assert.match(quotations, /status !== "DRAFT"/);
});

test("quotation calculation computes subtotal, discount, tax and total", () => {
  const result = calculateQuotation([
    { description: "Perforación", quantity: 10, unit: "METRO", unitPrice: 1000, lineDiscount: 0 },
    { description: "Visita", quantity: 1, unit: "SERVICIO", unitPrice: 2500, lineDiscount: 500 }
  ], { discountAmount: 500, taxRate: 16 });
  assert.equal(result.subtotal, "12000.00");
  assert.equal(result.discountAmount, "500.00");
  assert.equal(result.taxRate, "16.00");
  assert.equal(result.taxAmount, "1840.00");
  assert.equal(result.totalAmount, "13340.00");
});

test("quotation calculation rounds fractional quantities to cents", () => {
  const result = calculateQuotation([
    { description: "Fluido", quantity: 1.125, unit: "LITRO", unitPrice: 10.10, lineDiscount: 0 }
  ]);
  assert.equal(result.items[0].quantity, "1.125");
  assert.equal(result.items[0].lineTotal, "11.36");
  assert.equal(result.totalAmount, "11.36");
});

test("quotation calculation rejects discounts greater than line or subtotal", () => {
  assert.throws(() => calculateQuotation([
    { description: "Servicio", quantity: 1, unit: "SERVICIO", unitPrice: 100, lineDiscount: 101 }
  ]), /descuento del concepto/i);
  assert.throws(() => calculateQuotation([
    { description: "Servicio", quantity: 1, unit: "SERVICIO", unitPrice: 100, lineDiscount: 0 }
  ], { discountAmount: 101 }), /descuento general/i);
});
