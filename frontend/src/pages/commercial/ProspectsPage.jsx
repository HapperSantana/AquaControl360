import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { CalendarClock, Pencil, Plus, UserCheck } from "lucide-react";
import { prospectsApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import {
  Button, Card, DataTable, EmptyState, FormError, Modal, NumberField, PageHeader, Pagination, SelectField, StatusBadge,
  TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { PROSPECT_STAGE, optionsFrom } from "../../lib/domain.js";
import { formatDateTime, formatMoney, toDateTimeInput } from "../../lib/format.js";
import { qk, useCustomerOptions } from "../../lib/queries.js";
import { useDebounced } from "../../lib/hooks.js";

const EDITABLE_STAGES = ["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "LOST"];
// La Ciudad de México usa UTC−06:00 todo el año (sin horario de verano desde 2022).
const toIsoMexico = (value) => (value ? `${value.slice(0, 16)}:00-06:00` : null);

const schema = z.object({
  prospectName: f.text(2, 180, "El nombre del prospecto"),
  contactName: f.optText(150),
  phone: f.optText(40),
  email: f.email(),
  serviceInterest: f.optText(180),
  stage: z.enum(EDITABLE_STAGES),
  estimatedValue: f.optNumber(0, 999999999999),
  nextFollowUpAt: z.preprocess((v) => (v ? v : null), z.string().nullable()),
  customerId: f.optId(),
  notes: f.optText(6000)
});

function ProspectModal({ prospect, onClose }) {
  const customers = useCustomerOptions();
  const form = useForm({
    prospectName: prospect?.prospectName || "", contactName: prospect?.contactName || "", phone: prospect?.phone || "",
    email: prospect?.email || "", serviceInterest: prospect?.serviceInterest || "", stage: prospect?.stage && prospect.stage !== "WON" ? prospect.stage : "NEW",
    estimatedValue: prospect?.estimatedValue ?? "", nextFollowUpAt: toDateTimeInput(prospect?.nextFollowUpAt), customerId: prospect?.customerId ?? "", notes: prospect?.notes || ""
  });
  const mutation = useApiMutation((payload) => (prospect ? prospectsApi.update(prospect.id, payload) : prospectsApi.create(payload)), { invalidate: [qk.prospects], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (data) => ({ ...data, nextFollowUpAt: toIsoMexico(data.nextFollowUpAt) }));
  return (
    <Modal open size="lg" title={prospect ? "Editar prospecto" : "Nuevo prospecto"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="prospect-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="prospect-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="prospectName" label="Prospecto" required className="span-2" maxLength={180} />
          <TextField form={form} name="contactName" label="Persona de contacto" maxLength={150} />
          <TextField form={form} name="phone" label="Teléfono" maxLength={40} />
          <TextField form={form} name="email" label="Correo" type="email" />
          <TextField form={form} name="serviceInterest" label="Servicio de interés" maxLength={180} />
          <SelectField form={form} name="stage" label="Etapa" placeholder={null} options={EDITABLE_STAGES.map((s) => ({ value: s, label: PROSPECT_STAGE[s].label }))} />
          <NumberField form={form} name="estimatedValue" label="Valor estimado (MXN)" min={0} />
          <TextField form={form} name="nextFollowUpAt" label="Próximo seguimiento" type="datetime-local" hint="Hora de la Ciudad de México." />
          <SelectField form={form} name="customerId" label="Cliente existente (opcional)" placeholder="Sin vincular"
            options={(customers.data || []).map((c) => ({ value: c.id, label: c.businessName }))} />
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

const convertSchema = z.object({
  customerType: z.enum(["INDIVIDUAL", "COMPANY"]),
  businessName: f.optText(180),
  taxId: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null), z.string().max(20).nullable()),
  streetAddress: f.optText(220), neighborhood: f.optText(120), municipality: f.optText(120), state: f.optText(120), postalCode: f.optText(12)
});

function ConvertModal({ prospect, onClose }) {
  const navigate = useNavigate();
  const form = useForm({ customerType: "COMPANY", businessName: prospect.prospectName, taxId: "", streetAddress: "", neighborhood: "", municipality: "", state: "", postalCode: "" });
  const mutation = useApiMutation((payload) => prospectsApi.convert(prospect.id, payload), {
    invalidate: [qk.prospects, qk.customers],
    onSuccess: (data) => { onClose(); navigate(`/comercial/clientes/${data.customerId}`); }
  });
  const submit = useFormSubmit(form, convertSchema, mutation, (data) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null)));
  return (
    <Modal open size="lg" title="Convertir prospecto en cliente" description="Se creará el cliente con el contacto del prospecto y la etapa cambiará a Ganado." onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="success" type="submit" form="convert-form" loading={mutation.isPending}>Convertir</Button></>}>
      <form id="convert-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="customerType" label="Tipo de cliente" placeholder={null} options={[{ value: "COMPANY", label: "Persona moral" }, { value: "INDIVIDUAL", label: "Persona física" }]} />
          <TextField form={form} name="taxId" label="RFC" maxLength={20} />
          <TextField form={form} name="businessName" label="Razón social" className="span-2" maxLength={180} />
          <TextField form={form} name="streetAddress" label="Calle y número" className="span-2" />
          <TextField form={form} name="neighborhood" label="Colonia" />
          <TextField form={form} name="postalCode" label="C.P." />
          <TextField form={form} name="municipality" label="Municipio" />
          <TextField form={form} name="state" label="Estado" />
        </div>
      </form>
    </Modal>
  );
}

export default function ProspectsPage() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("ALL");
  const [due, setDue] = useState(false);
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null);
  const search = useDebounced(q);
  useEffect(() => setPage(1), [search, stage, due]);

  const query = useQuery({
    queryKey: [...qk.prospects, { search, stage, due, page }],
    queryFn: () => prospectsApi.list({ q: search || undefined, stage, dueFollowUpsOnly: due ? "true" : "false", page, pageSize: 20 }),
    placeholderData: keepPreviousData
  });

  return (
    <div className="stack-lg">
      <PageHeader title="Prospectos" description="Seguimiento comercial previo a la alta de clientes."
        actions={<Button icon={Plus} onClick={() => setModal({ type: "edit" })}>Nuevo prospecto</Button>} />
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="p-q">Buscar</label><input id="p-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, contacto, correo, servicio…" /></div>
          <div className="field"><label htmlFor="p-stage">Etapa</label>
            <select id="p-stage" className="select" value={stage} onChange={(e) => setStage(e.target.value)}>
              <option value="ALL">Todas</option>
              {optionsFrom(PROSPECT_STAGE).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <label className="checkbox" style={{ height: 36 }}><input type="checkbox" checked={due} onChange={(e) => setDue(e.target.checked)} /> Solo seguimientos vencidos</label>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={query.data?.prospects}
          empty={<EmptyState title="Sin prospectos" />}
          columns={[
            { key: "prospectName", header: "Prospecto", render: (p) => <div><div className="cell-title">{p.prospectName}</div><div className="cell-sub">{p.serviceInterest || ""}</div></div> },
            { key: "contact", header: "Contacto", render: (p) => <div><div>{p.contactName || "—"}</div><div className="cell-sub">{[p.phone, p.email].filter(Boolean).join(" · ")}</div></div> },
            { key: "stage", header: "Etapa", render: (p) => <StatusBadge map={PROSPECT_STAGE} value={p.stage} /> },
            { key: "value", header: "Valor estimado", align: "num", render: (p) => formatMoney(p.estimatedValue) },
            { key: "follow", header: "Seguimiento", render: (p) => (p.nextFollowUpAt ? <span className="row" style={{ gap: 4 }}><CalendarClock size={13} />{formatDateTime(p.nextFollowUpAt)}</span> : "—") },
            { key: "customer", header: "Cliente", render: (p) => p.customerName || "—" },
            { key: "actions", header: "", className: "actions", render: (p) => (
              <>
                {p.stage !== "WON" && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal({ type: "edit", prospect: p })} aria-label="Editar" />}
                {!p.customerId && p.stage !== "LOST" && can("customers.create") && <Button size="sm" variant="secondary" icon={UserCheck} onClick={() => setModal({ type: "convert", prospect: p })}>Convertir</Button>}
              </>
            ) }
          ]} />
        <Pagination pagination={query.data?.pagination} onPage={setPage} />
      </Card>
      {modal?.type === "edit" && <ProspectModal prospect={modal.prospect} onClose={() => setModal(null)} />}
      {modal?.type === "convert" && <Can permission="customers.create"><ConvertModal prospect={modal.prospect} onClose={() => setModal(null)} /></Can>}
    </div>
  );
}
