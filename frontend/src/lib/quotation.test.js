import { describe, expect, it } from "vitest";
import { previewQuotation } from "./quotation.js";

describe("previewQuotation", () => {
  it("calcula subtotal, descuento e IVA en centavos", () => {
    const result = previewQuotation(
      [{ quantity: 10, unitPrice: 1500, lineDiscount: 0 }, { quantity: 1, unitPrice: 0.333, lineDiscount: 0 }],
      { discountAmount: 100, taxRate: 16 }
    );
    expect(result.subtotal).toBe(15000.33);
    expect(result.taxAmount).toBe(2384.05);
    expect(result.totalAmount).toBe(17284.38);
  });
  it("detecta descuentos que exceden el importe", () => {
    expect(previewQuotation([{ quantity: 1, unitPrice: 10, lineDiscount: 20 }]).lineDiscountExceeds).toBe(true);
    expect(previewQuotation([{ quantity: 1, unitPrice: 10 }], { discountAmount: 11 }).discountExceeds).toBe(true);
  });
});
