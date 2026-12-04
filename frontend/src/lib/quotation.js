/**
 * Vista previa de totales de cotización con la misma aritmética del backend
 * (utils/quotation-calculations.js): centavos enteros, cantidades a milésimas,
 * descuento general antes de impuestos. El servidor recalcula y es la autoridad.
 */
export function previewQuotation(items, { discountAmount = 0, taxRate = 0 } = {}) {
  const toCents = (value) => Math.round(Number(value || 0) * 100);
  const lines = items.map((item) => {
    const quantityMilli = Math.round(Number(item.quantity || 0) * 1000);
    const gross = Math.floor((toCents(item.unitPrice) * quantityMilli + 500) / 1000);
    const discount = toCents(item.lineDiscount);
    return { gross, discount, total: gross - discount, invalid: discount > gross };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.total, 0);
  const discount = toCents(discountAmount);
  const base = subtotal - discount;
  const rateBp = Math.round(Number(taxRate || 0) * 100);
  const tax = Math.floor((base * rateBp + 5000) / 10000);
  return {
    lines: lines.map((line) => ({ ...line, total: line.total / 100 })),
    subtotal: subtotal / 100,
    discountAmount: discount / 100,
    taxAmount: tax / 100,
    totalAmount: (base + tax) / 100,
    discountExceeds: discount > subtotal,
    lineDiscountExceeds: lines.some((line) => line.invalid)
  };
}
