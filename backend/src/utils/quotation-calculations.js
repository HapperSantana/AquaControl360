/**
 * Cálculos monetarios para cotizaciones.
 * Los importes se convierten a centavos enteros para reducir errores de punto flotante.
 */
function toCents(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 999_999_999_999.99) {
    throw new RangeError(`${fieldName} debe ser un importe válido mayor o igual a cero.`);
  }
  return BigInt(Math.round(number * 100));
}

function centsToDecimal(cents) {
  const max = 99_999_999_999_999n; // DECIMAL(14,2)
  if (cents > max) throw new RangeError("El total excede el máximo permitido por DECIMAL(14,2).");
  return (Number(cents) / 100).toFixed(2);
}

export function calculateQuotation(items, { discountAmount = 0, taxRate = 0 } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new RangeError("La cotización debe contener al menos un concepto.");
  }

  const preparedItems = items.map((item, index) => {
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999_999_999.999) {
      throw new RangeError(`La cantidad del concepto ${index + 1} debe ser mayor que cero.`);
    }
    const quantityMilli = BigInt(Math.round(quantity * 1000));
    const unitPriceCents = toCents(item.unitPrice, `Precio unitario del concepto ${index + 1}`);
    const grossCents = (unitPriceCents * quantityMilli + 500n) / 1000n;
    const lineDiscountCents = toCents(item.lineDiscount ?? 0, `Descuento del concepto ${index + 1}`);
    if (lineDiscountCents > grossCents) {
      throw new RangeError(`El descuento del concepto ${index + 1} no puede superar su importe bruto.`);
    }
    const lineTotalCents = grossCents - lineDiscountCents;
    return {
      ...item,
      quantity: quantity.toFixed(3),
      unitPrice: centsToDecimal(unitPriceCents),
      lineDiscount: centsToDecimal(lineDiscountCents),
      lineTotal: centsToDecimal(lineTotalCents),
      sortOrder: Number.isInteger(item.sortOrder) ? item.sortOrder : index,
      _lineTotalCents: lineTotalCents
    };
  });

  const subtotalCents = preparedItems.reduce((sum, item) => sum + item._lineTotalCents, 0n);
  const discountCents = toCents(discountAmount, "Descuento general");
  if (discountCents > subtotalCents) {
    throw new RangeError("El descuento general no puede superar el subtotal.");
  }

  const rate = Number(taxRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new RangeError("La tasa de impuesto debe estar entre 0 y 100.");
  }
  const rateBasisPoints = BigInt(Math.round(rate * 100));
  const taxableBaseCents = subtotalCents - discountCents;
  const taxCents = (taxableBaseCents * rateBasisPoints + 5000n) / 10000n;
  const totalCents = taxableBaseCents + taxCents;

  return {
    items: preparedItems.map(({ _lineTotalCents, ...item }) => item),
    subtotal: centsToDecimal(subtotalCents),
    discountAmount: centsToDecimal(discountCents),
    taxRate: rate.toFixed(2),
    taxAmount: centsToDecimal(taxCents),
    totalAmount: centsToDecimal(totalCents)
  };
}
