import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { CheckCircle2, Clock, Droplets, FolderPlus, Pencil, Printer, Send, XCircle } from "lucide-react";
import { quotationsApi, projectsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Button, ConfirmDialog, FormError, LinkButton, Modal, NumberField, PageHeader, QueryState, SelectField, StatusBadge,
  TestDataBadge, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { QUOTATION_STATUS } from "../../lib/domain.js";
import { formatDate, formatMoney, formatNumber, isTestRecord, toDateKey, todayKey } from "../../lib/format.js";
import { qk, useManagerOptions } from "../../lib/queries.js";

const convertSchema = z.object({
  name: f.text(2, 180, "El nombre del proyecto"),
  description: f.optText(12000),
  siteAddress: f.optText(255),
  municipality: f.optText(120),
  state: f.optText(120),
  latitude: f.optNumber(-90, 90),
  longitude: f.optNumber(-180, 180),
  plannedStartDate: f.optDate(),
  plannedEndDate: f.optDate(),
  targetDepthM: f.optNumber(0, 100000),
  projectManagerId: f.optId()
}).superRefine((v, ctx) => {
  if ((v.latitude == null) !== (v.longitude == null)) ctx.addIssue({ code: "custom", path: ["longitude"], message: "Proporciona latitud y longitud juntas." });
  if (v.plannedStartDate && v.plannedEndDate && v.plannedEndDate < v.plannedStartDate) ctx.addIssue({ code: "custom", path: ["plannedEndDate"], message: "El término no puede ser anterior al inicio." });
});


function ConvertModal({ quotation, onClose }) {
  const navigate = useNavigate();
  const managers = useManagerOptions();
  const form = useForm({ name: "", description: "", siteAddress: "", municipality: "", state: "", latitude: "", longitude: "", plannedStartDate: "", plannedEndDate: "", targetDepthM: "", projectManagerId: "" });
  const mutation = useApiMutation((payload) => projectsApi.fromQuotation(quotation.id, payload), {
    invalidate: [qk.quotations, qk.projects],
    success: (data) => `Proyecto ${data.projectCode} creado con ${data.createdWorkOrders.length} orden(es) de trabajo y contrato ${data.contractNumber} en borrador.`,
    onSuccess: (data) => { onClose(); navigate(`/proyectos/${data.projectId}`); }
  });
  const submit = useFormSubmit(form, convertSchema, mutation);
  return (
    <Modal open size="lg" title={`Convertir ${quotation.quotationNumber} en proyecto`} onClose={onClose} busy={mutation.isPending}
      description="Se creará el proyecto (PLANNED), su contrato en borrador y una orden de trabajo por cada concepto con servicio de catálogo. El importe contratado será el total de la cotización."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="success" type="submit" form="convert-q" loading={mutation.isPending}>Crear proyecto</Button></>}>
      <form id="convert-q" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        {quotation.items.some((i) => !i.serviceId) && <Alert tone="info">Los conceptos personalizados (sin servicio de catálogo) no generan orden de trabajo.</Alert>}
        <div className="form-grid">
          <TextField form={form} name="name" label="Nombre del proyecto" required className="span-2" maxLength={180} />
          <TextField form={form} name="siteAddress" label="Dirección del sitio" className="span-2" maxLength={255} />
          <TextField form={form} name="municipality" label="Municipio" />
          <TextField form={form} name="state" label="Estado" />
          <NumberField form={form} name="latitude" label="Latitud" hint="Grados decimales" />
          <NumberField form={form} name="longitude" label="Longitud" hint="Grados decimales" />
          <TextField form={form} name="plannedStartDate" label="Inicio planeado" type="date" />
          <TextField form={form} name="plannedEndDate" label="Término planeado" type="date" />
          <NumberField form={form} name="targetDepthM" label="Profundidad objetivo" suffix="m" min={0} />
          {managers.data && <SelectField form={form} name="projectManagerId" label="Responsable" placeholder="Sin asignar" options={managers.data.map((u) => ({ value: u.id, label: `${u.full_name} · ${u.role_name}` }))} />}
          <TextAreaField form={form} name="description" label="Descripción" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

const TRANSITIONS = {
  SENT: { label: "Marcar como enviada", tone: "primary", icon: Send, permission: "quotations.update", message: "La cotización quedará bloqueada para edición y en espera de respuesta del cliente." },
  ACCEPTED: { label: "Registrar aceptación", tone: "success", icon: CheckCircle2, permission: "quotations.approve", message: "El cliente aceptó la cotización. Después podrás convertirla en proyecto." },
  REJECTED: { label: "Registrar rechazo", tone: "danger", icon: XCircle, permission: "quotations.approve", message: "La cotización se marcará como rechazada. Esta acción no se puede revertir." },
  EXPIRED: { label: "Marcar como vencida", tone: "secondary", icon: Clock, permission: "quotations.approve", message: "La vigencia ya concluyó; la cotización se marcará como vencida." }
};

export default function QuotationDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const [confirm, setConfirm] = useState(null);
  const [converting, setConverting] = useState(false);
  const query = useQuery({ queryKey: [...qk.quotations, "detail", id], queryFn: () => quotationsApi.get(id), select: (d) => d.quotation });
  const statusMutation = useApiMutation((status) => quotationsApi.setStatus(id, status), { invalidate: [qk.quotations], onSuccess: () => setConfirm(null) });

  return (
    <QueryState query={query}>
      {(q) => {
        const expired = q.validUntil && toDateKey(q.validUntil) < todayKey();
        const allowed = q.status === "DRAFT" ? ["SENT"] : q.status === "SENT" ? ["ACCEPTED", "REJECTED", ...(expired ? ["EXPIRED"] : [])] : [];
        return (
          <div className="stack-lg">
            <div className="no-print">
              <PageHeader
                breadcrumbs={[{ label: "Cotizaciones", to: "/comercial/cotizaciones" }, { label: q.quotationNumber }]}
                title={q.quotationNumber}
                badges={<><StatusBadge map={QUOTATION_STATUS} value={q.status} /><TestDataBadge show={isTestRecord(q.customerName)} /></>}
                description={`${q.customerName} · Elaboró ${q.preparedByName}`}
                actions={(
                  <>
                    <Button variant="secondary" icon={Printer} onClick={() => window.print()}>Imprimir / PDF</Button>
                    {q.status === "DRAFT" && can("quotations.update") && <LinkButton icon={Pencil} to={`/comercial/cotizaciones/${q.id}/editar`}>Editar</LinkButton>}
                    {allowed.filter((s) => can(TRANSITIONS[s].permission)).map((s) => (
                      <Button key={s} variant={TRANSITIONS[s].tone} icon={TRANSITIONS[s].icon} onClick={() => setConfirm(s)}>{TRANSITIONS[s].label}</Button>
                    ))}
                    {q.status === "ACCEPTED" && can("projects.create") && can("quotations.approve") && (
                      <Button variant="water" icon={FolderPlus} onClick={() => setConverting(true)}>Convertir en proyecto</Button>
                    )}
                    {q.status === "CONVERTED" && <LinkButton to={`/comercial/clientes/${q.customerId}`}>Ver proyectos del cliente</LinkButton>}
                  </>
                )}
              />
              {q.status === "SENT" && expired && <Alert tone="warning">La vigencia de esta cotización concluyó el {formatDate(q.validUntil)}.</Alert>}
            </div>

            <article className="print-doc">
              <div className="doc-head">
                <div className="doc-brand">
                  <div className="logo"><Droplets size={22} /></div>
                  <div>
                    <strong style={{ fontSize: 17, display: "block" }}>SOIL-MEX</strong>
                    <span className="muted small">Perforación, mantenimiento y equipamiento de pozos de agua</span>
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.08em" }} className="muted">Cotización</div>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{q.quotationNumber}</div>
                  <div className="small">Emisión: {formatDate(q.issueDate)}</div>
                  <div className="small">Vigencia: {q.validUntil ? formatDate(q.validUntil) : "Sin fecha"}</div>
                </div>
              </div>
              <div className="grid grid-2" style={{ gap: 12 }}>
                <div>
                  <div className="muted small">Cliente</div>
                  <strong>{q.customerName}</strong>
                  {q.customerTaxId && <div className="small">RFC: {q.customerTaxId}</div>}
                </div>
                <div style={{ textAlign: "right" }}>
                  <div className="muted small">Estado</div>
                  <strong>{QUOTATION_STATUS[q.status]?.label}</strong>
                  <div className="small">{q.requiresInvoice ? "Requiere factura" : "Sin factura"}</div>
                </div>
              </div>
              <table>
                <thead>
                  <tr><th>#</th><th>Concepto</th><th style={{ textAlign: "right" }}>Cantidad</th><th>Unidad</th><th style={{ textAlign: "right" }}>P. unitario</th><th style={{ textAlign: "right" }}>Descuento</th><th style={{ textAlign: "right" }}>Importe</th></tr>
                </thead>
                <tbody>
                  {q.items.map((item, index) => (
                    <tr key={item.id}>
                      <td>{index + 1}</td>
                      <td>{item.description}{item.serviceCode && <div className="muted small mono">{item.serviceCode}</div>}</td>
                      <td style={{ textAlign: "right" }} className="tabular">{formatNumber(item.quantity, 3)}</td>
                      <td>{item.unit}</td>
                      <td style={{ textAlign: "right" }} className="tabular">{formatMoney(item.unitPrice)}</td>
                      <td style={{ textAlign: "right" }} className="tabular">{Number(item.lineDiscount) ? formatMoney(item.lineDiscount) : "—"}</td>
                      <td style={{ textAlign: "right" }} className="tabular">{formatMoney(item.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="totals tabular">
                <div><span>Subtotal</span><span>{formatMoney(q.subtotal)}</span></div>
                {Number(q.discountAmount) > 0 && <div><span>Descuento</span><span>− {formatMoney(q.discountAmount)}</span></div>}
                <div><span>Impuestos ({formatNumber(q.taxRate)} %)</span><span>{formatMoney(q.taxAmount)}</span></div>
                <div className="grand"><span>Total MXN</span><span>{formatMoney(q.totalAmount)}</span></div>
              </div>
              {q.terms && (
                <div style={{ marginTop: 24 }}>
                  <strong>Condiciones comerciales</strong>
                  <p style={{ whiteSpace: "pre-wrap", marginTop: 6 }} className="small">{q.terms}</p>
                </div>
              )}
            </article>

            <ConfirmDialog open={Boolean(confirm)} title={confirm ? TRANSITIONS[confirm].label : ""} message={confirm ? TRANSITIONS[confirm].message : ""}
              tone={confirm ? (TRANSITIONS[confirm].tone === "secondary" ? "primary" : TRANSITIONS[confirm].tone) : "primary"} confirmLabel="Confirmar"
              busy={statusMutation.isPending} onClose={() => setConfirm(null)} onConfirm={() => statusMutation.mutate(confirm)} />
            {converting && <ConvertModal quotation={q} onClose={() => setConverting(false)} />}
          </div>
        );
      }}
    </QueryState>
  );
}
