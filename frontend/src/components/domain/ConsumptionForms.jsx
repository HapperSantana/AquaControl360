import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Droplet, Fuel } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Button, Card, DataTable, EmptyState, FormError, NumberField, SelectField, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../ui/index.js";
import { PRODUCT_TYPES } from "../../lib/domain.js";
import { formatDateTime, formatLiters, formatMoney, formatQuantity, nowDateTimeInput } from "../../lib/format.js";
import { qk, useAssignments, useOperationalProducts, useProjectWells, useWorkOrders } from "../../lib/queries.js";
import { isActiveEmployeeAssignment } from "./AssignmentsPanel.jsx";

function ResultCard({ result, unitLabel }) {
  if (!result) return null;
  return (
    <Alert tone="success" title={result.message}>
      Cantidad: <strong>{formatQuantity(result.quantity, result.unitOfMeasure)}</strong> · Costo unitario promedio: <strong>{formatMoney(result.unitCost)}</strong> ·
      Costo imputado al proyecto: <strong>{formatMoney(result.totalCost)}</strong> · Inventario restante: <strong>{formatQuantity(result.stockAfter, result.unitOfMeasure || unitLabel)}</strong>
    </Alert>
  );
}

function StockPreview({ product, quantity }) {
  if (!product) return null;
  const qty = Number(quantity || 0);
  const stock = Number(product.currentStock);
  const avg = Number(product.averageCost);
  const remaining = stock - qty;
  return (
    <div className="kpi-grid">
      <div className="kpi tone-info"><span className="kpi-label">Existencia actual</span><span className="kpi-value">{formatQuantity(stock, product.unitOfMeasure)}</span></div>
      <div className="kpi tone-navy"><span className="kpi-label">Costo promedio</span><span className="kpi-value">{formatMoney(avg)}</span><span className="kpi-hint">por {product.unitOfMeasure}</span></div>
      <div className="kpi tone-warning"><span className="kpi-label">Costo estimado del consumo</span><span className="kpi-value">{formatMoney(qty * avg)}</span><span className="kpi-hint">El servidor confirma el importe</span></div>
      <div className={`kpi ${remaining < 0 ? "tone-danger" : "tone-water"}`}><span className="kpi-label">Inventario restante</span><span className="kpi-value">{formatQuantity(remaining, product.unitOfMeasure)}</span></div>
    </div>
  );
}

const LITER_UNITS = ["L", "LT", "LITRO", "LITROS"];

const fuelSchema = (stock) => z.object({
  productId: f.id("Selecciona el combustible."),
  wellId: f.optId(),
  workOrderId: f.optId(),
  machineryId: f.id("Selecciona la maquinaria que recibe el combustible."),
  liters: f.positive(999999999),
  hourMeterReading: f.optNumber(0, 999999999),
  measurementMethod: z.enum(["MEASURED", "ESTIMATED"]),
  responsibleEmployeeId: f.optId(),
  movementAt: f.optDateTime(),
  reference: f.optText(100),
  notes: f.optText(12000)
}).refine((v) => stock == null || v.liters <= stock + 0.000001, { path: ["liters"], message: "Existencia insuficiente." });

/** Salida de combustible a maquinaria (POST /operations/projects/:id/fuel-issues). */
export function FuelIssueForm({ projectId }) {
  const { can } = useAuth();
  const products = useOperationalProducts("FUEL");
  const wells = useProjectWells(projectId);
  const orders = useWorkOrders(projectId);
  const assignments = useAssignments(projectId);
  const [result, setResult] = useState(null);
  const initial = { productId: "", wellId: "", workOrderId: "", machineryId: "", liters: "", hourMeterReading: "", measurementMethod: "MEASURED", responsibleEmployeeId: "", movementAt: nowDateTimeInput(), reference: "", notes: "" };
  const form = useForm(initial);
  const v = form.values;
  const fuelProducts = (products.data || []).filter((p) => LITER_UNITS.includes(String(p.unitOfMeasure).trim().toUpperCase()));
  const product = fuelProducts.find((p) => p.id === Number(v.productId));
  const machinery = (assignments.data?.machineryAssignments || []).filter((a) => !a.releasedAt && (!v.workOrderId || !a.workOrderId || a.workOrderId === Number(v.workOrderId)));
  const date = v.movementAt ? v.movementAt.slice(0, 10) : undefined;
  const employees = [...new Map((assignments.data?.employeeAssignments || []).filter((a) => isActiveEmployeeAssignment(a, date)).map((a) => [a.employeeId, a])).values()];
  const ordersForWell = (orders.data || []).filter((o) => !["CANCELLED"].includes(o.status) && (!v.wellId || !o.wellId || o.wellId === Number(v.wellId)));

  const mutation = useApiMutation((payload) => operationsApi.fuelIssue(projectId, payload), {
    invalidate: [qk.inventory, qk.operations(projectId), qk.finance],
    onSuccess: (data) => { setResult(data); form.reset({ ...initial, productId: v.productId, movementAt: nowDateTimeInput() }); }
  });
  const submit = useFormSubmit(form, fuelSchema(product ? Number(product.currentStock) : null), mutation, (d) => {
    const out = { ...d };
    if (out.movementAt === null) delete out.movementAt;
    return out;
  });

  if (!can("fuel.manage")) return <Alert tone="warning">Tu rol no tiene el permiso fuel.manage para registrar combustible.</Alert>;
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <ResultCard result={result} unitLabel="L" />
      <FormError form={form} />
      {!products.isLoading && !fuelProducts.length && <Alert tone="warning">No hay productos de tipo Combustible con unidad en litros. Regístralos en Inventario.</Alert>}
      {!assignments.isLoading && !(assignments.data?.machineryAssignments || []).some((a) => !a.releasedAt) && <Alert tone="warning">El proyecto no tiene maquinaria con asignación vigente; el combustible solo puede entregarse a maquinaria asignada.</Alert>}
      <div className="form-grid cols-3">
        <SelectField form={form} name="productId" label="Combustible" required
          options={fuelProducts.map((p) => ({ value: p.id, label: `${p.sku} · ${p.name} (${formatQuantity(p.currentStock, p.unitOfMeasure)})` }))} />
        <SelectField form={form} name="machineryId" label="Maquinaria" required options={machinery.map((a) => ({ value: a.machineryId, label: `${a.assetCode} · ${a.machineryName}` }))} />
        <NumberField form={form} name="liters" label="Litros entregados" required suffix="L" min={0} />
        <SelectField form={form} name="wellId" label="Pozo" placeholder="Sin pozo específico" options={(wells.data || []).map((w) => ({ value: w.id, label: w.wellCode }))} />
        <SelectField form={form} name="workOrderId" label="Orden de trabajo" placeholder="Sin orden" options={ordersForWell.map((o) => ({ value: o.id, label: `${o.workOrderNumber} · ${o.title}` }))} />
        <SelectField form={form} name="responsibleEmployeeId" label="Responsable" placeholder="Sin responsable" options={employees.map((a) => ({ value: a.employeeId, label: a.employeeName }))} hint="Personal con asignación vigente en la fecha." />
        <NumberField form={form} name="hourMeterReading" label="Lectura del horómetro" suffix="h" min={0} />
        <SelectField form={form} name="measurementMethod" label="Método de medición" placeholder={null} options={[{ value: "MEASURED", label: "Medido" }, { value: "ESTIMATED", label: "Estimado" }]} />
        <TextField form={form} name="movementAt" label="Fecha y hora" type="datetime-local" />
        <TextField form={form} name="reference" label="Referencia" maxLength={100} hint="Vale, ticket o folio" />
        <TextAreaField form={form} name="notes" label="Observaciones" className="span-2" />
      </div>
      <StockPreview product={product} quantity={v.liters} />
      <div className="form-actions"><Button type="submit" icon={Fuel} loading={mutation.isPending}>Registrar carga de combustible</Button></div>
    </form>
  );
}

const fluidSchema = (stock) => z.object({
  productId: f.id("Selecciona el fluido."),
  wellId: f.id("Selecciona el pozo."),
  workOrderId: f.optId(),
  quantity: f.positive(999999999),
  applicationDepthM: f.optNumber(0, 100000),
  responsibleEmployeeId: f.optId(),
  movementAt: f.optDateTime(),
  storageLocation: f.optText(100),
  reference: f.optText(100),
  applicationNotes: f.optText(12000)
}).refine((v) => stock == null || v.quantity <= stock + 0.000001, { path: ["quantity"], message: "Existencia insuficiente." });

/** Aplicación de fluidos de perforación (POST /operations/projects/:id/fluid-applications). */
export function FluidApplicationForm({ projectId }) {
  const { can } = useAuth();
  const products = useOperationalProducts("DRILLING_FLUID");
  const wells = useProjectWells(projectId);
  const orders = useWorkOrders(projectId);
  const assignments = useAssignments(projectId);
  const [result, setResult] = useState(null);
  const initial = { productId: "", wellId: "", workOrderId: "", quantity: "", applicationDepthM: "", responsibleEmployeeId: "", movementAt: nowDateTimeInput(), storageLocation: "", reference: "", applicationNotes: "" };
  const form = useForm(initial);
  const v = form.values;
  const product = (products.data || []).find((p) => p.id === Number(v.productId));
  const date = v.movementAt ? v.movementAt.slice(0, 10) : undefined;
  const employees = [...new Map((assignments.data?.employeeAssignments || []).filter((a) => isActiveEmployeeAssignment(a, date)).map((a) => [a.employeeId, a])).values()];
  const ordersForWell = (orders.data || []).filter((o) => o.status !== "CANCELLED" && (!v.wellId || !o.wellId || o.wellId === Number(v.wellId)));
  const well = (wells.data || []).find((w) => w.id === Number(v.wellId));

  const mutation = useApiMutation((payload) => operationsApi.fluidApplication(projectId, payload), {
    invalidate: [qk.inventory, qk.operations(projectId), qk.finance],
    onSuccess: (data) => { setResult(data); form.reset({ ...initial, productId: v.productId, wellId: v.wellId, movementAt: nowDateTimeInput() }); }
  });
  const submit = useFormSubmit(form, fluidSchema(product ? Number(product.currentStock) : null), mutation, (d) => {
    const out = { ...d };
    if (out.movementAt === null) delete out.movementAt;
    return out;
  });

  if (!can("fluids.manage")) return <Alert tone="warning">Tu rol no tiene el permiso fluids.manage para registrar fluidos.</Alert>;
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <ResultCard result={result} />
      <FormError form={form} />
      {!products.isLoading && !(products.data || []).length && <Alert tone="warning">No hay productos de tipo Fluido de perforación activos.</Alert>}
      <div className="form-grid cols-3">
        <SelectField form={form} name="productId" label={`Producto (${PRODUCT_TYPES.DRILLING_FLUID})`} required
          options={(products.data || []).map((p) => ({ value: p.id, label: `${p.sku} · ${p.name} (${formatQuantity(p.currentStock, p.unitOfMeasure)})` }))} />
        <SelectField form={form} name="wellId" label="Pozo" required options={(wells.data || []).map((w) => ({ value: w.id, label: w.wellCode }))} />
        <NumberField form={form} name="quantity" label="Cantidad aplicada" required suffix={product?.unitOfMeasure || ""} min={0} />
        <SelectField form={form} name="workOrderId" label="Orden de trabajo" placeholder="Sin orden" options={ordersForWell.map((o) => ({ value: o.id, label: `${o.workOrderNumber} · ${o.title}` }))} />
        <NumberField form={form} name="applicationDepthM" label="Profundidad de aplicación" suffix="m" min={0} hint={well ? `Profundidad actual del pozo: ${well.actualDepthM ?? 0} m` : undefined} />
        <SelectField form={form} name="responsibleEmployeeId" label="Responsable" placeholder="Sin responsable" options={employees.map((a) => ({ value: a.employeeId, label: a.employeeName }))} />
        <TextField form={form} name="movementAt" label="Fecha y hora" type="datetime-local" />
        <TextField form={form} name="storageLocation" label="Almacén / ubicación" maxLength={100} />
        <TextField form={form} name="reference" label="Referencia" maxLength={100} />
        <TextAreaField form={form} name="applicationNotes" label="Notas de aplicación" className="span-all" />
      </div>
      <StockPreview product={product} quantity={v.quantity} />
      <div className="form-actions"><Button type="submit" icon={Droplet} variant="water" loading={mutation.isPending}>Registrar aplicación de fluido</Button></div>
    </form>
  );
}

/** Consumos de combustible y fluidos imputados al proyecto. */
export function ConsumptionsPanel({ projectId, wellCode }) {
  const { can } = useAuth();
  const query = useQuery({ queryKey: [...qk.operations(projectId), "consumptions"], queryFn: () => operationsApi.consumptions(projectId), select: (d) => d.consumptions, enabled: can("inventory.read") });
  if (!can("inventory.read")) return null;
  const rows = (query.data || []).filter((r) => !wellCode || r.wellCode === wellCode);
  const totals = rows.reduce((acc, r) => { acc[r.productType] = (acc[r.productType] || 0) + Number(r.totalCost); return acc; }, {});
  return (
    <Card title="Consumos de inventario" subtitle={`Combustible ${formatMoney(totals.FUEL || 0)} · Fluidos ${formatMoney(totals.DRILLING_FLUID || 0)}`} flush>
      <DataTable loading={query.isLoading} error={query.error} rows={rows} rowKey="movementId"
        empty={<EmptyState title="Sin consumos registrados" />}
        columns={[
          { key: "movementAt", header: "Fecha", render: (r) => formatDateTime(r.movementAt) },
          { key: "product", header: "Producto", render: (r) => <div><div className="cell-title">{r.productName}</div><div className="cell-sub">{PRODUCT_TYPES[r.productType]} · {r.sku}</div></div> },
          { key: "quantity", header: "Cantidad", align: "num", render: (r) => (r.productType === "FUEL" ? formatLiters(r.quantity) : formatQuantity(r.quantity, r.unitOfMeasure)) },
          { key: "target", header: "Destino", render: (r) => <div className="small"><div>{r.machineryName || "—"}</div><div className="muted">{r.wellCode || ""}</div></div> },
          { key: "responsibleName", header: "Responsable", render: (r) => r.responsibleName || "—" },
          { key: "unitCost", header: "Costo unitario", align: "num", render: (r) => formatMoney(r.unitCost) },
          { key: "totalCost", header: "Costo", align: "num", render: (r) => <strong>{formatMoney(r.totalCost)}</strong> },
          { key: "reference", header: "Referencia", render: (r) => r.reference || "—" }
        ]} />
    </Card>
  );
}

