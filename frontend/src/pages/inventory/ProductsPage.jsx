import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { PackagePlus, Pencil, PlusCircle, SlidersHorizontal, History } from "lucide-react";
import { inventoryApi, operationsApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Badge, Button, Card, CheckboxField, DataTable, EmptyState, FormError, KpiCard, Modal, NumberField, PageHeader, SelectField, StatusBadge,
  TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { PRODUCT_TYPES, STOCK_STATUS } from "../../lib/domain.js";
import { formatMoney, formatQuantity, nowDateTimeInput } from "../../lib/format.js";
import { qk, useSuppliers } from "../../lib/queries.js";

const productTypeOptions = Object.entries(PRODUCT_TYPES).map(([value, label]) => ({ value, label }));

function ProductModal({ product, onClose }) {
  const editing = Boolean(product);
  const form = useForm({ sku: "", name: product?.name || "", productType: product?.productType || "FUEL", unitOfMeasure: product?.unitOfMeasure || "", minimumStock: product?.minimumStock ?? "", openingAverageCost: "", isActive: product ? Boolean(product.isActive) : true });
  const schema = editing
    ? z.object({ name: f.text(2, 180, "El nombre"), unitOfMeasure: f.text(1, 30, "La unidad"), minimumStock: f.number(0, 999999999), isActive: z.boolean() })
    : z.object({ sku: f.text(1, 60, "El SKU"), name: f.text(2, 180, "El nombre"), productType: z.enum(Object.keys(PRODUCT_TYPES)), unitOfMeasure: f.text(1, 30, "La unidad"), minimumStock: f.optNumber(0, 999999999), openingAverageCost: f.optNumber(0, 999999999.9999) });
  const mutation = useApiMutation((payload) => (editing ? inventoryApi.updateProduct(product.id, payload) : operationsApi.createProduct(payload)), { invalidate: [qk.inventory], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (data) => {
    if (!editing) return data;
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => (k === "minimumStock" ? Number(product[k]) !== Number(v) : k === "isActive" ? Boolean(product[k]) !== v : product[k] !== v)));
    if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
    return changed;
  });
  return (
    <Modal open size="lg" title={editing ? `Editar ${product.sku}` : "Nuevo producto"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="prod-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="prod-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          {!editing && <TextField form={form} name="sku" label="SKU" required maxLength={60} />}
          {!editing && <SelectField form={form} name="productType" label="Tipo de producto" required placeholder={null} options={productTypeOptions} />}
          <TextField form={form} name="name" label="Nombre" required maxLength={180} className="span-2" />
          <TextField form={form} name="unitOfMeasure" label="Unidad de medida" required maxLength={30} hint="El combustible solo puede emitirse a maquinaria si su unidad es L, LT o LITRO." />
          <NumberField form={form} name="minimumStock" label="Stock mínimo" min={0} required={editing} />
          {!editing && <NumberField form={form} name="openingAverageCost" label="Costo promedio inicial" min={0} hint="Opcional. Se recalcula con cada entrada." />}
          {editing && <CheckboxField form={form} name="isActive" label="Producto activo" />}
        </div>
      </form>
    </Modal>
  );
}

function ReceiptModal({ products, onClose }) {
  const suppliers = useSuppliers();
  const form = useForm({ productId: "", supplierId: "", quantity: "", unitCost: "", movementAt: nowDateTimeInput(), storageLocation: "", reference: "", notes: "" });
  const product = products.find((p) => p.id === Number(form.values.productId));
  const [result, setResult] = useState(null);
  const schema = z.object({ productId: f.id("Selecciona el producto."), supplierId: f.optId(), quantity: f.positive(999999999), unitCost: f.positive(999999999.9999), movementAt: f.optDateTime(), storageLocation: f.optText(100), reference: f.optText(100), notes: f.optText(12000) });
  const mutation = useApiMutation((payload) => operationsApi.receipt(payload), { invalidate: [qk.inventory], onSuccess: setResult });
  const submit = useFormSubmit(form, schema, mutation, (d) => { const o = { ...d }; if (o.movementAt === null) delete o.movementAt; return o; });
  return (
    <Modal open size="lg" title="Entrada de inventario (compra)" description="Incrementa existencias y recalcula el costo promedio. No genera costo de proyecto: el costo se reconoce al consumir." onClose={onClose} busy={mutation.isPending}
      footer={result ? <Button onClick={onClose}>Cerrar</Button> : <><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="rcpt-form" loading={mutation.isPending}>Registrar entrada</Button></>}>
      {result ? (
        <Alert tone="success" title={result.message}>Cantidad: <strong>{formatQuantity(result.quantity, product?.unitOfMeasure)}</strong> · Costo total: <strong>{formatMoney(result.totalCost)}</strong> · Nuevo costo promedio: <strong>{formatMoney(result.averageCost)}</strong> · Existencia: <strong>{formatQuantity(result.stockAfter, product?.unitOfMeasure)}</strong></Alert>
      ) : (
        <form id="rcpt-form" className="stack" onSubmit={submit} noValidate>
          <FormError form={form} />
          <div className="form-grid">
            <SelectField form={form} name="productId" label="Producto" required className="span-2" options={products.filter((p) => p.isActive).map((p) => ({ value: p.id, label: `${p.sku} · ${p.name} (${p.unitOfMeasure})` }))} />
            <NumberField form={form} name="quantity" label="Cantidad" required min={0} suffix={product?.unitOfMeasure} />
            <NumberField form={form} name="unitCost" label="Costo unitario (MXN)" required min={0} />
            <SelectField form={form} name="supplierId" label="Proveedor" placeholder="Sin proveedor" options={(suppliers.data || []).filter((s) => s.isActive).map((s) => ({ value: s.id, label: s.businessName }))} />
            <TextField form={form} name="movementAt" label="Fecha y hora" type="datetime-local" />
            <TextField form={form} name="storageLocation" label="Almacén / ubicación" maxLength={100} />
            <TextField form={form} name="reference" label="Referencia (factura/remisión)" maxLength={100} />
            <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
          </div>
          {form.values.quantity && form.values.unitCost && <p className="muted small">Importe de la entrada: <strong>{formatMoney(Number(form.values.quantity) * Number(form.values.unitCost))}</strong></p>}
        </form>
      )}
    </Modal>
  );
}

function AdjustmentModal({ products, onClose }) {
  const form = useForm({ productId: "", direction: "IN", quantity: "", unitCost: "", movementAt: nowDateTimeInput(), storageLocation: "", reference: "", reason: "", notes: "" });
  const product = products.find((p) => p.id === Number(form.values.productId));
  const schema = z.object({
    productId: f.id("Selecciona el producto."), direction: z.enum(["IN", "OUT"]), quantity: f.positive(999999999),
    unitCost: f.optNumber(0, 999999999.9999), movementAt: f.optDateTime(), storageLocation: f.optText(100),
    reference: f.text(2, 100, "La referencia"), reason: f.text(5, 4000, "El motivo"), notes: f.optText(12000)
  }).superRefine((v, ctx) => {
    if (v.direction === "IN" && v.unitCost == null) ctx.addIssue({ code: "custom", path: ["unitCost"], message: "Indica el costo unitario de la entrada." });
    if (v.direction === "OUT" && product && v.quantity > Number(product.currentStock) + 0.000001) ctx.addIssue({ code: "custom", path: ["quantity"], message: "El ajuste dejaría existencia negativa." });
  });
  const mutation = useApiMutation((payload) => inventoryApi.adjustment(payload), { invalidate: [qk.inventory], success: (d) => `Ajuste registrado. Existencia: ${formatQuantity(d.stockAfter, product?.unitOfMeasure)}.`, onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (d) => {
    const o = { ...d };
    ["movementAt", "unitCost"].forEach((k) => { if (o[k] === null || (k === "unitCost" && o.direction === "OUT")) delete o[k]; });
    return o;
  });
  return (
    <Modal open size="lg" title="Ajuste físico de inventario" description="Corrige diferencias de conteo. No genera costo de proyecto." onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="adj-form" loading={mutation.isPending}>Registrar ajuste</Button></>}>
      <form id="adj-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="productId" label="Producto" required className="span-2" options={products.filter((p) => p.isActive).map((p) => ({ value: p.id, label: `${p.sku} · ${p.name} — existencia ${formatQuantity(p.currentStock, p.unitOfMeasure)}` }))} />
          <SelectField form={form} name="direction" label="Tipo de ajuste" placeholder={null} options={[{ value: "IN", label: "Entrada (+)" }, { value: "OUT", label: "Salida (−)" }]} />
          <NumberField form={form} name="quantity" label="Cantidad" required min={0} suffix={product?.unitOfMeasure} />
          {form.values.direction === "IN" && <NumberField form={form} name="unitCost" label="Costo unitario" required min={0} />}
          <TextField form={form} name="reference" label="Referencia" required maxLength={100} hint="Ej. Conteo físico 30/11" />
          <TextField form={form} name="movementAt" label="Fecha y hora" type="datetime-local" />
          <TextField form={form} name="storageLocation" label="Almacén" maxLength={100} />
          <TextAreaField form={form} name="reason" label="Motivo" required className="span-all" />
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

export default function ProductsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [type, setType] = useState("ALL");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [q, setQ] = useState("");
  const [modal, setModal] = useState(null);
  const products = useQuery({ queryKey: [...qk.inventory, "products", type, includeInactive], queryFn: () => inventoryApi.products({ type, includeInactive: includeInactive ? "true" : undefined }), select: (d) => d.products });
  const lowStock = useQuery({ queryKey: [...qk.inventory, "low-stock"], queryFn: inventoryApi.lowStock, select: (d) => d.products });
  const allProducts = useQuery({ queryKey: [...qk.inventory, "products", "ALL", false], queryFn: () => inventoryApi.products({ type: "ALL" }), select: (d) => d.products, enabled: can("inventory.manage") || can("inventory.adjust") });
  const rows = (products.data || []).filter((p) => !q || `${p.sku} ${p.name}`.toLowerCase().includes(q.toLowerCase()));
  const inventoryValue = (products.data || []).reduce((s, p) => s + Number(p.currentStock) * Number(p.averageCost), 0);

  return (
    <div className="stack-lg">
      <PageHeader title="Productos y existencias" description="Kardex de combustible, fluidos, materiales y refacciones con costo promedio ponderado."
        actions={(
          <>
            <Can permission="inventory.manage"><Button variant="secondary" icon={PlusCircle} onClick={() => setModal({ type: "receipt" })}>Entrada por compra</Button></Can>
            <Can permission="inventory.adjust"><Button variant="secondary" icon={SlidersHorizontal} onClick={() => setModal({ type: "adjust" })}>Ajuste</Button></Can>
            <Can permission="inventory.manage"><Button icon={PackagePlus} onClick={() => setModal({ type: "product" })}>Nuevo producto</Button></Can>
          </>
        )} />
      <div className="kpi-grid">
        <KpiCard label="Productos" value={(products.data || []).length} tone="info" loading={products.isLoading} />
        <KpiCard label="Con stock bajo o agotado" value={(lowStock.data || []).length} tone={(lowStock.data || []).length ? "warning" : "success"} loading={lowStock.isLoading} />
        <KpiCard label="Valor de inventario" value={formatMoney(inventoryValue)} hint="Existencia × costo promedio" tone="navy" loading={products.isLoading} />
      </div>
      {(lowStock.data || []).length > 0 && (
        <Alert tone="warning" title="Productos en o por debajo del mínimo">
          {(lowStock.data || []).map((p) => `${p.name} (${formatQuantity(p.currentStock, p.unitOfMeasure)} / mín. ${formatQuantity(p.minimumStock, p.unitOfMeasure)})`).join(" · ")}
        </Alert>
      )}
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="pr-q">Buscar</label><input id="pr-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="SKU o nombre" /></div>
          <div className="field"><label htmlFor="pr-t">Tipo</label>
            <select id="pr-t" className="select" value={type} onChange={(e) => setType(e.target.value)}><option value="ALL">Todos</option>{productTypeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          </div>
          <label className="checkbox" style={{ height: 36 }}><input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} /> Incluir inactivos</label>
        </div>
        <DataTable loading={products.isLoading} error={products.error} onRetry={products.refetch} rows={rows} onRowClick={(p) => navigate(`/inventario/productos/${p.id}`)}
          empty={<EmptyState title="Sin productos" />}
          columns={[
            { key: "sku", header: "SKU", render: (p) => <span className="mono">{p.sku}</span> },
            { key: "name", header: "Producto", render: (p) => <div><div className="cell-title">{p.name}</div><div className="cell-sub">{PRODUCT_TYPES[p.productType]}</div></div> },
            { key: "unitOfMeasure", header: "Unidad" },
            { key: "currentStock", header: "Existencia", align: "num", render: (p) => <strong>{formatQuantity(p.currentStock, p.unitOfMeasure)}</strong> },
            { key: "minimumStock", header: "Mínimo", align: "num", render: (p) => formatQuantity(p.minimumStock) },
            { key: "averageCost", header: "Costo promedio", align: "num", render: (p) => formatMoney(p.averageCost) },
            { key: "stockStatus", header: "Estado", render: (p) => <div className="row"><StatusBadge map={STOCK_STATUS} value={p.stockStatus} />{!p.isActive && <Badge>Inactivo</Badge>}</div> },
            { key: "actions", header: "", className: "actions", render: (p) => (
              <>
                <Button size="sm" variant="ghost" icon={History} onClick={() => navigate(`/inventario/productos/${p.id}`)} aria-label="Movimientos" title="Historial de movimientos" />
                {can("inventory.manage") && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal({ type: "product", product: p })} aria-label="Editar" />}
              </>
            ) }
          ]} />
      </Card>
      {modal?.type === "product" && <ProductModal product={modal.product} onClose={() => setModal(null)} />}
      {modal?.type === "receipt" && <ReceiptModal products={allProducts.data || []} onClose={() => setModal(null)} />}
      {modal?.type === "adjust" && <AdjustmentModal products={allProducts.data || []} onClose={() => setModal(null)} />}
    </div>
  );
}
