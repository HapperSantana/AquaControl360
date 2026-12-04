import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Plus, Trash2 } from "lucide-react";
import { financeApi } from "../../api/services.js";
import {
  Alert, Button, Field, FormError, Modal, NumberField, SelectField, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../ui/index.js";
import { COST_CATEGORY_OPTIONS, PAYMENT_METHODS } from "../../lib/domain.js";
import { formatDate, formatMoney, roundMoney, toDateKey, todayKey } from "../../lib/format.js";
import { qk, useCustomerOptions, useProjectOptions, useProjectWells, useSuppliers, useWorkOrders } from "../../lib/queries.js";

/* -------------------------- Cuenta por cobrar -------------------------- */
const receivableSchema = z.object({
  projectId: f.id("Selecciona el proyecto."),
  description: f.text(3, 255, "La descripción"),
  issueDate: f.date("La fecha de emisión"),
  dueDate: f.optDate(),
  amount: f.positive()
}).refine((v) => !v.dueDate || v.dueDate >= v.issueDate, { path: ["dueDate"], message: "El vencimiento no puede ser anterior a la emisión." });

export function ReceivableFormModal({ project, onClose }) {
  const projects = useProjectOptions();
  const form = useForm({ projectId: project ? String(project.id) : "", description: "", issueDate: todayKey(), dueDate: "", amount: "" });
  const list = project ? [project] : projects.data || [];
  const selected = list.find((p) => String(p.id) === String(form.values.projectId));
  const mutation = useApiMutation((payload) => financeApi.createReceivable(payload), { invalidate: [qk.finance], onSuccess: onClose });
  const submit = useFormSubmit(form, receivableSchema, mutation, (d) => ({ ...d, customerId: selected.customerId }));
  return (
    <Modal open size="lg" title="Nueva cuenta por cobrar" onClose={onClose} busy={mutation.isPending}
      description="El cliente se toma del proyecto, como exige el backend."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="rec-form" loading={mutation.isPending}>Registrar</Button></>}>
      <form id="rec-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="projectId" label="Proyecto" required className="span-2" disabled={Boolean(project)}
            options={list.map((p) => ({ value: p.id, label: `${p.projectCode} · ${p.name} — ${p.customerName}` }))} />
          {selected && <div className="span-all"><Alert tone="info">Cliente: <strong>{selected.customerName}</strong></Alert></div>}
          <TextField form={form} name="description" label="Concepto" required className="span-2" maxLength={255} hint="Ej. Anticipo 50 %, Estimación 1" />
          <TextField form={form} name="issueDate" label="Fecha de emisión" type="date" required />
          <TextField form={form} name="dueDate" label="Fecha de vencimiento" type="date" />
          <NumberField form={form} name="amount" label="Importe (MXN)" required min={0} />
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------- Cobros -------------------------------- */
export function CustomerPaymentModal({ customerId: fixedCustomer, projectId: fixedProject, onClose }) {
  const customers = useCustomerOptions();
  const projects = useProjectOptions();
  const [header, setHeader] = useState({ customerId: fixedCustomer ? String(fixedCustomer) : "", projectId: fixedProject ? String(fixedProject) : "", paymentDate: todayKey(), amount: "", paymentMethod: "TRANSFER", bankReference: "", bankAccountLabel: "", notes: "" });
  const [allocations, setAllocations] = useState({});
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);

  const receivables = useQuery({
    queryKey: [...qk.finance, "receivables", "customer-open", header.customerId],
    queryFn: () => financeApi.receivables({ customerId: header.customerId }),
    select: (d) => d.receivables.filter((r) => !["PAID", "CANCELLED"].includes(r.status)),
    enabled: Boolean(header.customerId)
  });
  const openReceivables = (receivables.data || []).filter((r) => !header.projectId || String(r.projectId) === header.projectId);
  const customerProjects = (projects.data || []).filter((p) => String(p.customerId) === header.customerId);
  const allocated = roundMoney(Object.values(allocations).reduce((s, v) => s + Number(v || 0), 0));

  const mutation = useApiMutation((payload) => financeApi.createCustomerPayment(payload), {
    invalidate: [qk.finance],
    success: (d) => `Cobro registrado. Aplicado ${formatMoney(d.allocatedAmount)} · sin aplicar ${formatMoney(d.unappliedAmount)}.`,
    silentError: true,
    onSuccess: onClose
  });

  const submit = (event) => {
    event.preventDefault();
    if (mutation.isPending) return;
    const e = {};
    if (!header.customerId) e.customerId = "Selecciona el cliente.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(header.paymentDate)) e.paymentDate = "Indica la fecha.";
    const amount = Number(header.amount);
    if (!(amount > 0)) e.amount = "El importe debe ser mayor que cero.";
    if (header.paymentMethod.length < 2) e.paymentMethod = "Indica el método.";
    const allocs = Object.entries(allocations).filter(([, v]) => Number(v) > 0).map(([id, v]) => ({ receivableId: Number(id), amountApplied: Number(v) }));
    allocs.forEach((a) => {
      const r = openReceivables.find((x) => x.id === a.receivableId);
      if (r && a.amountApplied > Number(r.outstanding) + 0.001) e[`alloc-${a.receivableId}`] = `Máximo ${formatMoney(r.outstanding)}`;
    });
    if (allocated - amount > 0.001) e.allocations = "Las aplicaciones no pueden superar el importe recibido.";
    setErrors(e);
    if (Object.keys(e).length) return;
    setServerError(null);
    mutation.mutate({
      customerId: Number(header.customerId),
      projectId: header.projectId ? Number(header.projectId) : null,
      paymentDate: header.paymentDate,
      amount,
      paymentMethod: header.paymentMethod,
      bankReference: header.bankReference.trim() || null,
      bankAccountLabel: header.bankAccountLabel.trim() || null,
      notes: header.notes.trim() || null,
      allocations: allocs
    }, { onError: (error) => setServerError(error.message) });
  };

  const set = (key) => (event) => { setHeader((h) => ({ ...h, [key]: event.target.value })); if (key === "customerId" || key === "projectId") setAllocations({}); };

  return (
    <Modal open size="xl" title="Registrar cobro de cliente" onClose={onClose} busy={mutation.isPending}
      description="Un cobro es una entrada de efectivo. Puede aplicarse a cuentas por cobrar o quedar como anticipo sin aplicar."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="pay-form" loading={mutation.isPending}>Registrar cobro</Button></>}>
      <form id="pay-form" className="stack" onSubmit={submit} noValidate>
        {serverError && <Alert tone="danger">{serverError}</Alert>}
        <div className="form-grid cols-3">
          <Field label="Cliente" required error={errors.customerId} className="span-2">
            <select className="select" value={header.customerId} onChange={set("customerId")} disabled={Boolean(fixedCustomer)}>
              <option value="">Selecciona…</option>
              {(customers.data || []).map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </Field>
          <Field label="Proyecto (opcional)">
            <select className="select" value={header.projectId} onChange={set("projectId")} disabled={Boolean(fixedProject) || !header.customerId}>
              <option value="">Sin proyecto</option>
              {customerProjects.map((p) => <option key={p.id} value={p.id}>{p.projectCode} · {p.name}</option>)}
            </select>
          </Field>
          <Field label="Fecha de pago" required error={errors.paymentDate}><input type="date" className="input" value={header.paymentDate} onChange={set("paymentDate")} /></Field>
          <Field label="Importe recibido (MXN)" required error={errors.amount}><input type="number" min="0" step="0.01" className="input" value={header.amount} onChange={set("amount")} /></Field>
          <Field label="Método de pago" required error={errors.paymentMethod}>
            <select className="select" value={header.paymentMethod} onChange={set("paymentMethod")}>{PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
          </Field>
          <Field label="Referencia bancaria"><input className="input" maxLength={120} value={header.bankReference} onChange={set("bankReference")} /></Field>
          <Field label="Cuenta bancaria"><input className="input" maxLength={100} value={header.bankAccountLabel} onChange={set("bankAccountLabel")} placeholder="Ej. BBVA ****1234" /></Field>
          <Field label="Notas"><input className="input" value={header.notes} onChange={set("notes")} /></Field>
        </div>
        <div className="card">
          <div className="card-header"><h3>Aplicación a cuentas por cobrar</h3><span className="small muted tabular">Aplicado {formatMoney(allocated)} · Sin aplicar {formatMoney(Math.max(0, Number(header.amount || 0) - allocated))}</span></div>
          <div className="card-body">
            {errors.allocations && <Alert tone="danger">{errors.allocations}</Alert>}
            {!header.customerId ? <p className="muted">Selecciona un cliente para ver sus cuentas abiertas.</p>
              : receivables.isLoading ? <p className="muted">Cargando…</p>
              : !openReceivables.length ? <p className="muted">El cliente no tiene cuentas por cobrar abiertas{header.projectId ? " en este proyecto" : ""}. El cobro quedará como anticipo sin aplicar.</p>
              : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Proyecto</th><th>Concepto</th><th>Vence</th><th className="num">Saldo</th><th className="num">Aplicar</th></tr></thead>
                    <tbody>
                      {openReceivables.map((r) => (
                        <tr key={r.id}>
                          <td className="mono">{r.projectCode}</td>
                          <td>{r.description}</td>
                          <td>{formatDate(r.dueDate)}</td>
                          <td className="num">{formatMoney(r.outstanding)}</td>
                          <td className="num" style={{ width: 170 }}>
                            <input type="number" min="0" step="0.01" max={r.outstanding} className="input" style={{ textAlign: "right" }} value={allocations[r.id] ?? ""}
                              aria-invalid={errors[`alloc-${r.id}`] ? "true" : undefined} onChange={(e) => setAllocations((a) => ({ ...a, [r.id]: e.target.value }))} />
                            {errors[`alloc-${r.id}`] && <div className="error small">{errors[`alloc-${r.id}`]}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function AllocatePaymentModal({ payment, onClose }) {
  const receivables = useQuery({
    queryKey: [...qk.finance, "receivables", "customer-open", String(payment.customerId)],
    queryFn: () => financeApi.receivables({ customerId: payment.customerId }),
    select: (d) => d.receivables.filter((r) => !["PAID", "CANCELLED"].includes(r.status) && (!payment.projectId || r.projectId === payment.projectId))
  });
  const form = useForm({ receivableId: "", amountApplied: "" });
  const selected = (receivables.data || []).find((r) => r.id === Number(form.values.receivableId));
  const limit = Math.min(Number(payment.unappliedAmount), selected ? Number(selected.outstanding) : Infinity);
  const schema = z.object({ receivableId: f.id("Selecciona la cuenta por cobrar."), amountApplied: f.positive() })
    .refine((v) => v.amountApplied <= limit + 0.001, { path: ["amountApplied"], message: `Máximo ${formatMoney(limit)}.` });
  const mutation = useApiMutation((payload) => financeApi.allocatePayment(payment.id, payload), { invalidate: [qk.finance], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation);
  return (
    <Modal open title="Aplicar cobro" description={`${payment.customerName} · ${formatMoney(payment.unappliedAmount)} disponibles`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="alloc-form" loading={mutation.isPending}>Aplicar</Button></>}>
      <form id="alloc-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        {!receivables.isLoading && !(receivables.data || []).length && <Alert tone="info">No hay cuentas por cobrar abiertas para este cliente{payment.projectId ? " y proyecto" : ""}.</Alert>}
        <SelectField form={form} name="receivableId" label="Cuenta por cobrar" required
          options={(receivables.data || []).map((r) => ({ value: r.id, label: `${r.projectCode} · ${r.description} — saldo ${formatMoney(r.outstanding)}` }))}
          onValueChange={(value) => { const r = (receivables.data || []).find((x) => String(x.id) === value); if (r) form.set("amountApplied", String(Math.min(Number(r.outstanding), Number(payment.unappliedAmount)))); }} />
        <NumberField form={form} name="amountApplied" label="Importe a aplicar" required min={0} />
      </form>
    </Modal>
  );
}

/* --------------------------- Gasto manual ------------------------------ */
const costSchema = z.object({
  categoryCode: f.text(2, 40, "La categoría"),
  costDate: f.date("La fecha"),
  description: f.text(3, 255, "La descripción"),
  quantity: f.optPositive(999999999),
  unit: f.optText(30),
  unitCost: f.optNumber(0, 999999999.9999),
  amount: f.positive(),
  wellId: f.optId(),
  workOrderId: f.optId(),
  supplierId: f.optId(),
  expenseNumber: f.optText(50),
  notes: f.optText(12000)
});

export function ManualCostModal({ projectId, onClose }) {
  const wells = useProjectWells(projectId);
  const orders = useWorkOrders(projectId);
  const suppliers = useSuppliers();
  const form = useForm({ categoryCode: "OTHER_COST", costDate: todayKey(), description: "", quantity: "", unit: "", unitCost: "", amount: "", wellId: "", workOrderId: "", supplierId: "", expenseNumber: "", notes: "" });
  const v = form.values;
  const computed = v.quantity && v.unitCost ? roundMoney(Number(v.quantity) * Number(v.unitCost)) : null;
  const mutation = useApiMutation((payload) => financeApi.createCost(projectId, payload), { invalidate: [qk.finance, qk.operations(projectId)], onSuccess: onClose });
  const submit = useFormSubmit(form, costSchema, mutation);
  return (
    <Modal open size="lg" title="Registrar gasto del proyecto" onClose={onClose} busy={mutation.isPending}
      description="Se reconoce como costo del proyecto y queda pendiente de pago. No registres aquí combustible o fluidos consumidos desde inventario: esas salidas ya generan su costo."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="cost-form" loading={mutation.isPending}>Registrar gasto</Button></>}>
      <form id="cost-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid cols-3">
          <SelectField form={form} name="categoryCode" label="Categoría de costo" required placeholder={null} options={COST_CATEGORY_OPTIONS} />
          <TextField form={form} name="costDate" label="Fecha del costo" type="date" required />
          <TextField form={form} name="expenseNumber" label="Folio / comprobante" maxLength={50} />
          <TextField form={form} name="description" label="Descripción" required className="span-all" maxLength={255} />
          <NumberField form={form} name="quantity" label="Cantidad" min={0} />
          <TextField form={form} name="unit" label="Unidad" maxLength={30} />
          <NumberField form={form} name="unitCost" label="Costo unitario" min={0} />
          <NumberField form={form} name="amount" label="Importe total (MXN)" required min={0}
            hint={computed != null ? <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 0, height: "auto" }} onClick={() => form.set("amount", String(computed))}>Usar cantidad × costo = {formatMoney(computed)}</button> : undefined} />
          <SelectField form={form} name="supplierId" label="Proveedor" placeholder="Sin proveedor" options={(suppliers.data || []).filter((s) => s.isActive).map((s) => ({ value: s.id, label: s.businessName }))} />
          <SelectField form={form} name="wellId" label="Pozo" placeholder="Sin pozo" options={(wells.data || []).map((w) => ({ value: w.id, label: w.wellCode }))} />
          <SelectField form={form} name="workOrderId" label="Orden de trabajo" placeholder="Sin orden" options={(orders.data || []).map((o) => ({ value: o.id, label: o.workOrderNumber }))} />
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

/* ------------------- Pago (gasto manual / factura) --------------------- */
export function PaymentModal({ title, description, maxAmount, onSubmit, invalidate = [qk.finance], onClose }) {
  const form = useForm({ paymentDate: todayKey(), amount: maxAmount != null ? String(maxAmount) : "", paymentMethod: "TRANSFER", bankReference: "" });
  const schema = z.object({ paymentDate: f.date("La fecha"), amount: f.positive(), paymentMethod: f.text(2, 40, "El método"), bankReference: f.optText(120) })
    .refine((v) => maxAmount == null || v.amount <= maxAmount + 0.001, { path: ["amount"], message: `El pago excede el saldo pendiente (${formatMoney(maxAmount)}).` });
  const mutation = useApiMutation(onSubmit, { invalidate, onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation);
  return (
    <Modal open title={title} description={description} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="pm-form" loading={mutation.isPending}>Registrar pago</Button></>}>
      <form id="pm-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="paymentDate" label="Fecha de pago" type="date" required />
          <NumberField form={form} name="amount" label="Importe (MXN)" required min={0} hint={maxAmount != null ? `Saldo pendiente: ${formatMoney(maxAmount)}` : undefined} />
          <SelectField form={form} name="paymentMethod" label="Método" placeholder={null} options={PAYMENT_METHODS} />
          <TextField form={form} name="bankReference" label="Referencia bancaria" maxLength={120} />
        </div>
      </form>
    </Modal>
  );
}

/* ---------------------- Factura de proveedor --------------------------- */
let lineSeq = 1;
export function SupplierInvoiceModal({ onClose }) {
  const suppliers = useSuppliers();
  const [header, setHeader] = useState({ supplierId: "", invoiceNumber: "", issueDate: todayKey(), dueDate: "", taxAmount: "0", notes: "" });
  const [lines, setLines] = useState([{ key: lineSeq++, description: "", quantity: "", unitPrice: "", lineAmount: "", projectId: "", costEntryId: "" }]);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const projects = useProjectOptions();
  const projectIds = [...new Set(lines.map((l) => l.projectId).filter(Boolean))];
  const costsByProject = useQuery({
    queryKey: [...qk.finance, "costs-for-invoice", projectIds.join(",")],
    queryFn: async () => Object.fromEntries(await Promise.all(projectIds.map(async (id) => [id, (await financeApi.projectCosts(id)).costs.filter((c) => c.status === "RECOGNIZED")]))),
    enabled: projectIds.length > 0
  });
  const subtotal = roundMoney(lines.reduce((s, l) => s + Number(l.lineAmount || 0), 0));
  const total = roundMoney(subtotal + Number(header.taxAmount || 0));
  const mutation = useApiMutation((payload) => financeApi.createPayable(payload), { invalidate: [qk.finance], silentError: true, onSuccess: onClose });
  const update = (key, patch) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const submit = (event) => {
    event.preventDefault();
    if (mutation.isPending) return;
    const e = {};
    if (!header.supplierId) e.supplierId = "Selecciona el proveedor.";
    if (!header.invoiceNumber.trim()) e.invoiceNumber = "Indica el folio.";
    if (header.dueDate && header.dueDate < header.issueDate) e.dueDate = "El vencimiento no puede ser anterior a la emisión.";
    if (!(total > 0)) e.total = "El total debe ser mayor que cero.";
    lines.forEach((l, i) => {
      if (l.description.trim().length < 3) e[`d${i}`] = "Mínimo 3 caracteres";
      if (l.lineAmount === "" || Number(l.lineAmount) < 0) e[`a${i}`] = "Importe requerido";
    });
    setErrors(e);
    if (Object.keys(e).length) return;
    setServerError(null);
    mutation.mutate({
      supplierId: Number(header.supplierId),
      invoiceNumber: header.invoiceNumber.trim(),
      issueDate: header.issueDate,
      dueDate: header.dueDate || null,
      currency: "MXN",
      subtotal,
      taxAmount: Number(header.taxAmount || 0),
      totalAmount: total,
      notes: header.notes.trim() || null,
      lines: lines.map((l) => ({
        description: l.description.trim(),
        quantity: l.quantity ? Number(l.quantity) : null,
        unitPrice: l.unitPrice ? Number(l.unitPrice) : null,
        lineAmount: Number(l.lineAmount),
        costEntryId: l.costEntryId ? Number(l.costEntryId) : null
      }))
    }, { onError: (error) => setServerError(error.message) });
  };

  return (
    <Modal open size="xl" title="Registrar factura de proveedor" onClose={onClose} busy={mutation.isPending}
      description="Registra la obligación de pago. Vincula cada concepto con un costo ya reconocido del proyecto para no duplicar costos."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="si-form" loading={mutation.isPending}>Registrar factura</Button></>}>
      <form id="si-form" className="stack" onSubmit={submit} noValidate>
        {serverError && <Alert tone="danger">{serverError}</Alert>}
        <div className="form-grid cols-3">
          <Field label="Proveedor" required error={errors.supplierId}>
            <select className="select" value={header.supplierId} onChange={(e) => setHeader({ ...header, supplierId: e.target.value })}>
              <option value="">Selecciona…</option>
              {(suppliers.data || []).filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.businessName}</option>)}
            </select>
          </Field>
          <Field label="Folio de factura" required error={errors.invoiceNumber}><input className="input" maxLength={80} value={header.invoiceNumber} onChange={(e) => setHeader({ ...header, invoiceNumber: e.target.value })} /></Field>
          <Field label="Fecha de emisión" required><input type="date" className="input" value={header.issueDate} onChange={(e) => setHeader({ ...header, issueDate: e.target.value })} /></Field>
          <Field label="Vencimiento" error={errors.dueDate}><input type="date" className="input" value={header.dueDate} onChange={(e) => setHeader({ ...header, dueDate: e.target.value })} /></Field>
          <Field label="Notas" className="span-2"><input className="input" value={header.notes} onChange={(e) => setHeader({ ...header, notes: e.target.value })} /></Field>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Concepto</th><th>Proyecto</th><th>Costo vinculado</th><th className="num">Cant.</th><th className="num">P. unit.</th><th className="num">Importe</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key}>
                  <td style={{ minWidth: 200 }}><input className="input" value={l.description} maxLength={255} onChange={(e) => update(l.key, { description: e.target.value })} aria-invalid={errors[`d${i}`] ? "true" : undefined} />{errors[`d${i}`] && <div className="error small">{errors[`d${i}`]}</div>}</td>
                  <td style={{ minWidth: 160 }}>
                    <select className="select" value={l.projectId} onChange={(e) => update(l.key, { projectId: e.target.value, costEntryId: "" })}>
                      <option value="">Sin vincular</option>
                      {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.projectCode}</option>)}
                    </select>
                  </td>
                  <td style={{ minWidth: 200 }}>
                    <select className="select" value={l.costEntryId} disabled={!l.projectId} onChange={(e) => {
                      const cost = (costsByProject.data?.[l.projectId] || []).find((c) => String(c.id) === e.target.value);
                      update(l.key, { costEntryId: e.target.value, description: l.description || cost?.description || "", lineAmount: l.lineAmount || (cost ? String(cost.amount) : "") });
                    }}>
                      <option value="">Sin costo</option>
                      {(costsByProject.data?.[l.projectId] || []).map((c) => <option key={c.id} value={c.id}>{formatDate(c.costDate)} · {c.description} · {formatMoney(c.amount)}</option>)}
                    </select>
                  </td>
                  <td className="num" style={{ width: 90 }}><input className="input" type="number" min="0" step="any" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} /></td>
                  <td className="num" style={{ width: 120 }}><input className="input" type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => update(l.key, { unitPrice: e.target.value, lineAmount: l.quantity && e.target.value ? String(roundMoney(Number(l.quantity) * Number(e.target.value))) : l.lineAmount })} /></td>
                  <td className="num" style={{ width: 140 }}><input className="input" type="number" min="0" step="0.01" value={l.lineAmount} onChange={(e) => update(l.key, { lineAmount: e.target.value })} aria-invalid={errors[`a${i}`] ? "true" : undefined} /></td>
                  <td><Button size="sm" variant="ghost" icon={Trash2} disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))} aria-label="Quitar" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row between">
          <Button size="sm" variant="secondary" icon={Plus} onClick={() => setLines((x) => [...x, { key: lineSeq++, description: "", quantity: "", unitPrice: "", lineAmount: "", projectId: "", costEntryId: "" }])}>Agregar concepto</Button>
          <div className="stack tabular" style={{ gap: 4, minWidth: 260 }}>
            <div className="row between"><span className="muted">Subtotal</span><span>{formatMoney(subtotal)}</span></div>
            <div className="row between"><span className="muted">Impuestos</span><input className="input" style={{ width: 130, height: 30, textAlign: "right" }} type="number" min="0" step="0.01" value={header.taxAmount} onChange={(e) => setHeader({ ...header, taxAmount: e.target.value })} /></div>
            <div className="row between"><strong>Total</strong><strong>{formatMoney(total)}</strong></div>
            {errors.total && <span className="error small">{errors.total}</span>}
          </div>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------ Presupuesto ---------------------------- */
let budgetSeq = 1;
export function BudgetEditorModal({ projectId, budget, onClose }) {
  const [lines, setLines] = useState(() => (budget?.lines?.length
    ? budget.lines.map((l) => ({ key: budgetSeq++, categoryCode: l.categoryCode, description: l.description, quantity: l.quantity ?? "", unit: l.unit ?? "", unitCost: l.unitCost ?? "", lineAmount: String(Number(l.lineAmount)) }))
    : [{ key: budgetSeq++, categoryCode: "FUEL", description: "", quantity: "", unit: "", unitCost: "", lineAmount: "" }]));
  const [budgetDate, setBudgetDate] = useState(toDateKey(budget?.budgetDate) || todayKey());
  const [notes, setNotes] = useState(budget?.notes || "");
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const mutation = useApiMutation((payload) => (budget ? financeApi.updateBudget(budget.id, payload) : financeApi.createBudget(projectId, payload)), { invalidate: [qk.finance], silentError: true, onSuccess: onClose });
  const amountOf = (l) => (l.lineAmount !== "" ? Number(l.lineAmount) : l.quantity !== "" && l.unitCost !== "" ? roundMoney(Number(l.quantity) * Number(l.unitCost)) : 0);
  const total = useMemo(() => roundMoney(lines.reduce((s, l) => s + amountOf(l), 0)), [lines]);
  const update = (key, patch) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const submit = (event) => {
    event.preventDefault();
    if (mutation.isPending) return;
    const e = {};
    lines.forEach((l, i) => {
      if (l.description.trim().length < 3) e[`d${i}`] = "Mínimo 3 caracteres";
      if (l.lineAmount === "" && (l.quantity === "" || l.unitCost === "")) e[`a${i}`] = "Importe o cantidad × costo";
      if (l.quantity !== "" && !(Number(l.quantity) > 0)) e[`a${i}`] = "Cantidad > 0";
    });
    setErrors(e);
    if (Object.keys(e).length) return;
    setServerError(null);
    mutation.mutate({
      budgetDate,
      notes: notes.trim() || null,
      lines: lines.map((l) => {
        const line = { categoryCode: l.categoryCode, description: l.description.trim() };
        if (l.quantity !== "") line.quantity = Number(l.quantity);
        if (l.unit.trim()) line.unit = l.unit.trim();
        if (l.unitCost !== "") line.unitCost = Number(l.unitCost);
        if (l.lineAmount !== "") line.lineAmount = Number(l.lineAmount);
        return line;
      })
    }, { onError: (error) => setServerError(error.message) });
  };

  return (
    <Modal open size="xl" title={budget ? `Editar presupuesto v${budget.versionNumber}` : "Nuevo presupuesto (borrador)"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="bud-form" loading={mutation.isPending}>Guardar borrador</Button></>}>
      <form id="bud-form" className="stack" onSubmit={submit} noValidate>
        {serverError && <Alert tone="danger">{serverError}</Alert>}
        <div className="form-grid">
          <Field label="Fecha del presupuesto"><input type="date" className="input" value={budgetDate} onChange={(e) => setBudgetDate(e.target.value)} /></Field>
          <Field label="Notas"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Categoría</th><th>Descripción</th><th className="num">Cant.</th><th>Unidad</th><th className="num">Costo unit.</th><th className="num">Importe</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key}>
                  <td style={{ minWidth: 190 }}><select className="select" value={l.categoryCode} onChange={(e) => update(l.key, { categoryCode: e.target.value })}>{COST_CATEGORY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></td>
                  <td style={{ minWidth: 200 }}><input className="input" value={l.description} maxLength={255} onChange={(e) => update(l.key, { description: e.target.value })} />{errors[`d${i}`] && <div className="error small">{errors[`d${i}`]}</div>}</td>
                  <td style={{ width: 90 }}><input className="input" type="number" min="0" step="any" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} /></td>
                  <td style={{ width: 90 }}><input className="input" value={l.unit} maxLength={30} onChange={(e) => update(l.key, { unit: e.target.value })} /></td>
                  <td style={{ width: 120 }}><input className="input" type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => update(l.key, { unitCost: e.target.value })} /></td>
                  <td style={{ width: 150 }}><input className="input" type="number" min="0" step="0.01" placeholder={amountOf(l) ? String(amountOf(l)) : ""} value={l.lineAmount} onChange={(e) => update(l.key, { lineAmount: e.target.value })} />{errors[`a${i}`] && <div className="error small">{errors[`a${i}`]}</div>}</td>
                  <td><Button size="sm" variant="ghost" icon={Trash2} disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))} aria-label="Quitar" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row between">
          <Button size="sm" variant="secondary" icon={Plus} onClick={() => setLines((x) => [...x, { key: budgetSeq++, categoryCode: "OTHER_COST", description: "", quantity: "", unit: "", unitCost: "", lineAmount: "" }])}>Agregar partida</Button>
          <strong className="tabular">Total: {formatMoney(total)}</strong>
        </div>
        <p className="muted small">Si dejas el importe vacío, el servidor calcula cantidad × costo unitario.</p>
      </form>
    </Modal>
  );
}
