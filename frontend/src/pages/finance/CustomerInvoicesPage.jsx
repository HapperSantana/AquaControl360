import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Plus } from "lucide-react";
import { financeApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Button, Card, DataTable, EmptyState, FormError, Modal, NumberField, PageHeader, SelectField, StatusBadge, TextAreaField, TextField,
  f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { BILLING_STATUS, BILLING_TRANSITIONS, optionsFrom, statusMeta } from "../../lib/domain.js";
import { formatDate, formatMoney, roundMoney, todayKey } from "../../lib/format.js";
import { qk, useProjectOptions } from "../../lib/queries.js";

function RequestModal({ onClose }) {
  const projects = useProjectOptions();
  const form = useForm({ projectId: "", receivableId: "", requestDate: todayKey(), notes: "" });
  const project = (projects.data || []).find((p) => String(p.id) === form.values.projectId);
  const receivables = useQuery({ queryKey: [...qk.finance, "receivables", "project", form.values.projectId], queryFn: () => financeApi.receivables({ projectId: form.values.projectId }), select: (d) => d.receivables.filter((r) => r.status !== "CANCELLED"), enabled: Boolean(form.values.projectId) });
  const schema = z.object({ projectId: f.id("Selecciona el proyecto."), receivableId: f.optId(), requestDate: f.date("La fecha"), notes: f.optText(12000) });
  const mutation = useApiMutation((payload) => financeApi.createCustomerInvoice(payload), { invalidate: [qk.finance], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (d) => ({ ...d, customerId: project.customerId }));
  return (
    <Modal open size="lg" title="Solicitud de facturación" description="El sistema registra el seguimiento; el CFDI se emite con el proceso fiscal autorizado." onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="ci-form" loading={mutation.isPending}>Registrar solicitud</Button></>}>
      <form id="ci-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="projectId" label="Proyecto" required className="span-2" options={(projects.data || []).map((p) => ({ value: p.id, label: `${p.projectCode} · ${p.name} — ${p.customerName}` }))} />
          <SelectField form={form} name="receivableId" label="Cuenta por cobrar (opcional)" placeholder="Sin vincular" options={(receivables.data || []).map((r) => ({ value: r.id, label: `${r.description} · ${formatMoney(r.amount)}` }))} />
          <TextField form={form} name="requestDate" label="Fecha de solicitud" type="date" required />
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

function StatusModal({ invoice, next, onClose }) {
  const issued = next === "ISSUED";
  const form = useForm({ issueDate: todayKey(), cfdiUuid: "", subtotal: "", taxAmount: "", totalAmount: "", notes: "" });
  const schema = issued
    ? z.object({ issueDate: f.date("La fecha de emisión"), cfdiUuid: z.string().trim().uuid("UUID de CFDI inválido."), subtotal: f.number(0), taxAmount: f.number(0), totalAmount: f.number(0), notes: f.optText(12000) })
      .refine((v) => Math.abs(roundMoney(v.subtotal + v.taxAmount) - v.totalAmount) <= 0.01, { path: ["totalAmount"], message: "El total debe ser igual a subtotal más impuestos." })
    : z.object({ notes: f.optText(12000) });
  const mutation = useApiMutation((payload) => financeApi.setCustomerInvoiceStatus(invoice.id, { billingStatus: next, ...payload }), { invalidate: [qk.finance], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (d) => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== null)));
  return (
    <Modal open size={issued ? "lg" : undefined} title={`Cambiar a «${statusMeta(BILLING_STATUS, next).label}»`} description={`${invoice.customerName} · ${invoice.projectCode}`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant={next === "CANCELLED" ? "danger" : "primary"} type="submit" form="cis-form" loading={mutation.isPending}>Confirmar</Button></>}>
      <form id="cis-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        {issued && <Alert tone="info">Registra los datos del CFDI emitido fuera del sistema. AquaControl 360 no timbra comprobantes.</Alert>}
        <div className="form-grid">
          {issued && (
            <>
              <TextField form={form} name="issueDate" label="Fecha de emisión" type="date" required />
              <TextField form={form} name="cfdiUuid" label="UUID del CFDI" required className="mono" />
              <NumberField form={form} name="subtotal" label="Subtotal" required min={0} />
              <NumberField form={form} name="taxAmount" label="Impuestos" required min={0} />
              <NumberField form={form} name="totalAmount" label="Total" required min={0} />
            </>
          )}
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

export default function CustomerInvoicesPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("ALL");
  const [modal, setModal] = useState(null);
  const query = useQuery({ queryKey: [...qk.finance, "customer-invoices", status], queryFn: () => financeApi.customerInvoices({ status }), select: (d) => d.customerInvoices });
  return (
    <div className="stack-lg">
      <PageHeader title="Solicitudes de factura" description="Seguimiento de la facturación a clientes: Solicitada → En preparación → Emitida."
        actions={<Can permission="finance.customer_invoices.manage"><Button icon={Plus} onClick={() => setModal({ type: "new" })}>Nueva solicitud</Button></Can>} />
      <Card flush>
        <div className="toolbar">
          <div className="field"><label htmlFor="ci-s">Estado</label><select id="ci-s" className="select" value={status} onChange={(e) => setStatus(e.target.value)}><option value="ALL">Todos</option>{optionsFrom(BILLING_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={query.data}
          empty={<EmptyState title="Sin solicitudes de factura" />}
          columns={[
            { key: "requestDate", header: "Solicitud", render: (i) => formatDate(i.requestDate) },
            { key: "customerName", header: "Cliente", render: (i) => <div><div className="cell-title">{i.customerName}</div><div className="cell-sub mono">{i.projectCode}</div></div> },
            { key: "billingStatus", header: "Estado", render: (i) => <StatusBadge map={BILLING_STATUS} value={i.billingStatus} /> },
            { key: "issueDate", header: "Emisión", render: (i) => formatDate(i.issueDate) },
            { key: "cfdiUuid", header: "UUID CFDI", render: (i) => (i.cfdiUuid ? <span className="mono small">{i.cfdiUuid}</span> : "—") },
            { key: "totalAmount", header: "Total", align: "num", render: (i) => formatMoney(i.totalAmount) },
            { key: "actions", header: "", className: "actions", render: (i) => (can("finance.customer_invoices.manage") ? (BILLING_TRANSITIONS[i.billingStatus] || []).map((next) => (
              <Button key={next} size="sm" variant={next === "CANCELLED" ? "ghost" : "secondary"} onClick={() => setModal({ type: "status", invoice: i, next })}>{statusMeta(BILLING_STATUS, next).label}</Button>
            )) : null) }
          ]} />
      </Card>
      {modal?.type === "new" && <RequestModal onClose={() => setModal(null)} />}
      {modal?.type === "status" && <StatusModal invoice={modal.invoice} next={modal.next} onClose={() => setModal(null)} />}
    </div>
  );
}
