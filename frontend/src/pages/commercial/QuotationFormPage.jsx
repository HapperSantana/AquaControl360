import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Plus, Save, Trash2 } from "lucide-react";
import { prospectsApi, quotationsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { Alert, Badge, Button, Card, Field, Loader, ErrorState, PageHeader, useApiMutation, useToast } from "../../components/ui/index.js";
import { ApiError } from "../../api/client.js";
import { formatMoney, todayKey, toDateKey } from "../../lib/format.js";
import { previewQuotation } from "../../lib/quotation.js";
import { qk, useCustomerOptions, useServiceOptions } from "../../lib/queries.js";

let lineSeq = 1;
const newLine = (patch = {}) => ({ key: lineSeq++, mode: "service", serviceId: "", description: "", quantity: "1", unit: "", unitPrice: "", useRate: true, lineDiscount: "0", ...patch });

/** Formulario de cotización (POST /quotations y PUT /quotations/:id en DRAFT). */
export default function QuotationFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const customers = useCustomerOptions();
  const services = useServiceOptions();
  const prospects = useQuery({ queryKey: [...qk.prospects, "options"], queryFn: () => prospectsApi.list({ pageSize: 100 }), select: (d) => d.prospects.filter((p) => p.stage !== "LOST"), enabled: can("prospects.manage") });
  const existing = useQuery({ queryKey: [...qk.quotations, "detail", id], queryFn: () => quotationsApi.get(id), select: (d) => d.quotation, enabled: editing });

  const [header, setHeader] = useState({ customerId: params.get("customer") || "", prospectId: "", issueDate: todayKey(), validUntil: "", discountAmount: "0", taxRate: "16", requiresInvoice: true, terms: "" });
  const [lines, setLines] = useState([newLine()]);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const [loadedId, setLoadedId] = useState(null);

  useEffect(() => {
    const q = existing.data;
    if (!q || loadedId === q.id) return;
    setHeader({
      customerId: String(q.customerId), prospectId: q.prospectId ? String(q.prospectId) : "", issueDate: toDateKey(q.issueDate) || todayKey(),
      validUntil: toDateKey(q.validUntil) || "", discountAmount: String(Number(q.discountAmount)), taxRate: String(Number(q.taxRate)),
      requiresInvoice: Boolean(q.requiresInvoice), terms: q.terms || ""
    });
    setLines(q.items.map((item) => newLine({
      mode: item.serviceId ? "service" : "custom", serviceId: item.serviceId ? String(item.serviceId) : "", description: item.description,
      quantity: String(Number(item.quantity)), unit: item.unit, unitPrice: String(Number(item.unitPrice)), useRate: false, lineDiscount: String(Number(item.lineDiscount))
    })));
    setLoadedId(q.id);
  }, [existing.data, loadedId]);

  const serviceMap = useMemo(() => new Map((services.data || []).map((s) => [String(s.id), s])), [services.data]);
  const priceFor = (line) => {
    if (line.mode === "service" && line.useRate) return serviceMap.get(line.serviceId)?.currentUnitPrice ?? "";
    return line.unitPrice;
  };
  const preview = previewQuotation(lines.map((line) => ({ quantity: line.quantity, unitPrice: priceFor(line), lineDiscount: line.lineDiscount })), { discountAmount: header.discountAmount, taxRate: header.taxRate });

  const updateLine = (key, patch) => setLines((list) => list.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const onSelectService = (key, serviceId) => {
    const service = serviceMap.get(serviceId);
    updateLine(key, { serviceId, unit: service?.defaultUnit || "", useRate: service?.currentUnitPrice != null, unitPrice: service?.currentUnitPrice != null ? "" : "" });
  };

  const mutation = useApiMutation((payload) => (editing ? quotationsApi.update(id, payload) : quotationsApi.create(payload)), {
    invalidate: [qk.quotations],
    silentError: true,
    onSuccess: (data) => navigate(`/comercial/cotizaciones/${editing ? id : data.quotationId}`)
  });

  const validate = () => {
    const e = {};
    if (!header.customerId) e.customerId = "Selecciona el cliente.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(header.issueDate)) e.issueDate = "Indica la fecha de emisión.";
    if (header.validUntil && header.validUntil < header.issueDate) e.validUntil = "La vigencia no puede ser anterior a la emisión.";
    const discount = Number(header.discountAmount || 0);
    if (!Number.isFinite(discount) || discount < 0) e.discountAmount = "Descuento inválido.";
    const tax = Number(header.taxRate || 0);
    if (!Number.isFinite(tax) || tax < 0 || tax > 100) e.taxRate = "La tasa debe estar entre 0 y 100.";
    if (header.terms.length > 12000) e.terms = "Máximo 12,000 caracteres.";
    if (!lines.length) e.lines = "Agrega al menos un concepto.";
    if (lines.length > 100) e.lines = "Máximo 100 conceptos.";
    lines.forEach((line, index) => {
      const le = {};
      const qty = Number(line.quantity);
      if (!Number.isFinite(qty) || qty <= 0) le.quantity = "Cantidad > 0";
      if (line.mode === "service") {
        if (!line.serviceId) le.serviceId = "Selecciona un servicio";
        if (!line.useRate && (line.unitPrice === "" || Number(line.unitPrice) < 0)) le.unitPrice = "Precio requerido";
      } else {
        if (line.description.trim().length < 2) le.description = "Descripción requerida";
        if (!line.unit.trim()) le.unit = "Unidad requerida";
        if (line.unitPrice === "" || Number(line.unitPrice) < 0) le.unitPrice = "Precio requerido";
      }
      if (line.description && line.description.trim().length > 255) le.description = "Máximo 255 caracteres";
      if (Number(line.lineDiscount || 0) < 0) le.lineDiscount = "Descuento inválido";
      if (Object.keys(le).length) e[`line-${index}`] = le;
    });
    if (preview.lineDiscountExceeds) e.lines = "Un descuento por concepto supera su importe bruto.";
    if (preview.discountExceeds) e.discountAmount = "El descuento general no puede superar el subtotal.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = (event) => {
    event.preventDefault();
    if (mutation.isPending) return;
    setServerError(null);
    if (!validate()) { toast.error("Revisa los datos de la cotización."); return; }
    const payload = {
      customerId: Number(header.customerId),
      prospectId: header.prospectId ? Number(header.prospectId) : null,
      issueDate: header.issueDate,
      validUntil: header.validUntil || null,
      discountAmount: Number(header.discountAmount || 0),
      taxRate: Number(header.taxRate || 0),
      requiresInvoice: header.requiresInvoice,
      terms: header.terms.trim() || null,
      items: lines.map((line, index) => {
        const item = { quantity: Number(line.quantity), lineDiscount: Number(line.lineDiscount || 0), sortOrder: index };
        if (line.mode === "service") {
          item.serviceId = Number(line.serviceId);
          if (line.description.trim()) item.description = line.description.trim();
          if (line.unit.trim()) item.unit = line.unit.trim();
          if (!line.useRate) item.unitPrice = Number(line.unitPrice);
        } else {
          item.serviceId = null;
          item.description = line.description.trim();
          item.unit = line.unit.trim();
          item.unitPrice = Number(line.unitPrice);
        }
        return item;
      })
    };
    mutation.mutate(payload, {
      onError: (error) => {
        const extra = error instanceof ApiError && Object.keys(error.fieldErrors).length ? ` (${Object.entries(error.fieldErrors).map(([k, v]) => `${k}: ${v[0]}`).join("; ")})` : "";
        setServerError(`${error.message}${extra}`);
      }
    });
  };

  if (editing && existing.isLoading) return <Loader />;
  if (editing && existing.isError) return <ErrorState error={existing.error} onRetry={existing.refetch} />;
  if (editing && existing.data && existing.data.status !== "DRAFT") {
    return <Alert tone="warning" title="Cotización no editable">Solo se pueden editar cotizaciones en estado Borrador.</Alert>;
  }

  const lineErr = (index, field) => errors[`line-${index}`]?.[field];

  return (
    <form className="stack-lg" onSubmit={submit} noValidate>
      <PageHeader
        breadcrumbs={[{ label: "Cotizaciones", to: "/comercial/cotizaciones" }, { label: editing ? existing.data?.quotationNumber : "Nueva" }]}
        title={editing ? `Editar ${existing.data?.quotationNumber}` : "Nueva cotización"}
        description="La cotización se guarda como borrador. Los totales se recalculan en el servidor."
        actions={<><Button variant="secondary" onClick={() => navigate(-1)}>Cancelar</Button><Button type="submit" icon={Save} loading={mutation.isPending}>Guardar borrador</Button></>}
      />
      {serverError && <Alert tone="danger" title="No se guardó la cotización">{serverError}</Alert>}

      <Card title="Datos generales">
        <div className="form-grid cols-3">
          <Field label="Cliente" name="customerId" required error={errors.customerId} className="span-2">
            <select id="f-customerId" className="select" value={header.customerId} onChange={(e) => setHeader({ ...header, customerId: e.target.value })} aria-invalid={errors.customerId ? "true" : undefined}>
              <option value="">{customers.isLoading ? "Cargando…" : "Selecciona un cliente activo…"}</option>
              {(customers.data || []).map((c) => <option key={c.id} value={c.id}>{c.businessName}{c.taxId ? ` · ${c.taxId}` : ""}</option>)}
            </select>
          </Field>
          {can("prospects.manage") ? (
            <Field label="Prospecto relacionado" name="prospectId">
              <select id="f-prospectId" className="select" value={header.prospectId} onChange={(e) => setHeader({ ...header, prospectId: e.target.value })}>
                <option value="">Ninguno</option>
                {(prospects.data || []).filter((p) => !p.customerId || String(p.customerId) === header.customerId).map((p) => <option key={p.id} value={p.id}>{p.prospectName}</option>)}
              </select>
            </Field>
          ) : <div />}
          <Field label="Fecha de emisión" name="issueDate" required error={errors.issueDate}>
            <input id="f-issueDate" type="date" className="input" value={header.issueDate} onChange={(e) => setHeader({ ...header, issueDate: e.target.value })} />
          </Field>
          <Field label="Vigencia hasta" name="validUntil" error={errors.validUntil} hint="Opcional">
            <input id="f-validUntil" type="date" className="input" value={header.validUntil} min={header.issueDate} onChange={(e) => setHeader({ ...header, validUntil: e.target.value })} />
          </Field>
          <Field label="Facturación" name="requiresInvoice">
            <label className="checkbox" style={{ height: 36 }}>
              <input type="checkbox" checked={header.requiresInvoice} onChange={(e) => setHeader({ ...header, requiresInvoice: e.target.checked, taxRate: e.target.checked ? header.taxRate || "16" : "0" })} /> Requiere factura (CFDI)
            </label>
          </Field>
        </div>
      </Card>

      <Card title="Conceptos" subtitle="Servicios del catálogo o conceptos personalizados" actions={(
        <>
          <Button size="sm" variant="secondary" icon={Plus} onClick={() => setLines((l) => [...l, newLine()])}>Servicio</Button>
          <Button size="sm" variant="secondary" icon={Plus} onClick={() => setLines((l) => [...l, newLine({ mode: "custom", useRate: false })])}>Concepto personalizado</Button>
        </>
      )}>
        <div className="stack">
          {errors.lines && <Alert tone="danger">{errors.lines}</Alert>}
          {lines.map((line, index) => {
            const service = serviceMap.get(line.serviceId);
            const hasRate = service?.currentUnitPrice != null;
            return (
              <div key={line.key} className="card" style={{ padding: 14, background: "var(--gray-50)" }}>
                <div className="row between" style={{ marginBottom: 10 }}>
                  <strong className="small">Concepto {index + 1} · {line.mode === "service" ? "Servicio de catálogo" : "Personalizado"}</strong>
                  <div className="row">
                    <strong className="tabular">{formatMoney(preview.lines[index]?.total)}</strong>
                    <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setLines((l) => l.filter((x) => x.key !== line.key))} disabled={lines.length === 1} aria-label="Quitar concepto" />
                  </div>
                </div>
                <div className="form-grid quote-line">
                  {line.mode === "service" ? (
                    <Field label="Servicio" required error={lineErr(index, "serviceId")}>
                      <select className="select" value={line.serviceId} onChange={(e) => onSelectService(line.key, e.target.value)}>
                        <option value="">Selecciona…</option>
                        {(services.data || []).map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                      </select>
                    </Field>
                  ) : (
                    <Field label="Descripción" required error={lineErr(index, "description")}>
                      <input className="input" value={line.description} maxLength={255} onChange={(e) => updateLine(line.key, { description: e.target.value })} />
                    </Field>
                  )}
                  <Field label="Cantidad" required error={lineErr(index, "quantity")}>
                    <input className="input" type="number" min="0" step="any" value={line.quantity} onChange={(e) => updateLine(line.key, { quantity: e.target.value })} />
                  </Field>
                  <Field label="Unidad" required={line.mode === "custom"} error={lineErr(index, "unit")}>
                    <input className="input" value={line.unit} maxLength={30} placeholder={service?.defaultUnit || ""} onChange={(e) => updateLine(line.key, { unit: e.target.value })} />
                  </Field>
                  <Field label="Precio unitario" required error={lineErr(index, "unitPrice")}
                    hint={line.mode === "service" && service ? (hasRate ? (line.useRate ? "Tarifa vigente" : "Precio manual") : "Sin tarifa: captura manual") : undefined}>
                    <input className="input" type="number" min="0" step="0.01" value={line.mode === "service" && line.useRate ? (service?.currentUnitPrice ?? "") : line.unitPrice}
                      disabled={line.mode === "service" && line.useRate} onChange={(e) => updateLine(line.key, { unitPrice: e.target.value })} />
                  </Field>
                  <Field label="Descuento" error={lineErr(index, "lineDiscount")}>
                    <input className="input" type="number" min="0" step="0.01" value={line.lineDiscount} onChange={(e) => updateLine(line.key, { lineDiscount: e.target.value })} />
                  </Field>
                </div>
                {line.mode === "service" && service && (
                  <div className="row" style={{ marginTop: 8 }}>
                    {hasRate ? (
                      <label className="checkbox small"><input type="checkbox" checked={line.useRate} onChange={(e) => updateLine(line.key, { useRate: e.target.checked, unitPrice: e.target.checked ? "" : String(service.currentUnitPrice) })} /> Usar la tarifa vigente a la fecha de emisión (la determina el servidor)</label>
                    ) : <Badge tone="warning">Servicio sin tarifa registrada: el precio es obligatorio</Badge>}
                    <input className="input" style={{ maxWidth: 360, height: 30 }} placeholder="Descripción personalizada (opcional)" maxLength={255} value={line.description} onChange={(e) => updateLine(line.key, { description: e.target.value })} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid grid-2">
        <Card title="Condiciones comerciales">
          <Field label="Términos y condiciones" error={errors.terms} hint="Forma de pago, alcances, exclusiones, tiempos de entrega…">
            <textarea className="textarea" rows={8} value={header.terms} maxLength={12000} onChange={(e) => setHeader({ ...header, terms: e.target.value })} />
          </Field>
        </Card>
        <Card title="Totales" subtitle="Vista previa; el servidor recalcula al guardar">
          <div className="stack">
            <div className="form-grid">
              <Field label="Descuento general (MXN)" error={errors.discountAmount}>
                <input className="input" type="number" min="0" step="0.01" value={header.discountAmount} onChange={(e) => setHeader({ ...header, discountAmount: e.target.value })} />
              </Field>
              <Field label="Tasa de impuesto (%)" error={errors.taxRate} hint="IVA general: 16 %">
                <input className="input" type="number" min="0" max="100" step="0.01" value={header.taxRate} onChange={(e) => setHeader({ ...header, taxRate: e.target.value })} />
              </Field>
            </div>
            <dl className="stack" style={{ gap: 8, margin: 0 }}>
              <div className="row between"><dt className="muted">Subtotal</dt><dd className="tabular" style={{ margin: 0 }}>{formatMoney(preview.subtotal)}</dd></div>
              <div className="row between"><dt className="muted">Descuento</dt><dd className="tabular" style={{ margin: 0 }}>− {formatMoney(preview.discountAmount)}</dd></div>
              <div className="row between"><dt className="muted">Impuestos ({Number(header.taxRate || 0)} %)</dt><dd className="tabular" style={{ margin: 0 }}>{formatMoney(preview.taxAmount)}</dd></div>
              <div className="row between" style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}><dt><strong>Total</strong></dt><dd className="tabular" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{formatMoney(preview.totalAmount)}</dd></div>
            </dl>
            {lines.some((l) => l.mode === "service" && l.useRate) && header.issueDate !== todayKey() && (
              <Alert tone="info">Se muestra la tarifa vigente hoy; el servidor aplicará la tarifa vigente a la fecha de emisión.</Alert>
            )}
          </div>
        </Card>
      </div>
    </form>
  );
}
