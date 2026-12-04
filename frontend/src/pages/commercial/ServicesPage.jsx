import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { BadgeDollarSign, Pencil, Plus, Power } from "lucide-react";
import { servicesApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, FormError, Modal, NumberField, PageHeader, Pagination,
  TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { formatDate, formatMoney, todayKey } from "../../lib/format.js";
import { qk } from "../../lib/queries.js";
import { useDebounced } from "../../lib/hooks.js";

const serviceSchema = z.object({
  code: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v), z.string().min(2, "Mínimo 2 caracteres.").max(40).regex(/^[A-Z0-9_-]+$/, "Solo letras, números, guion y guion bajo.")),
  name: f.text(2, 150, "El nombre"),
  description: f.optText(6000),
  defaultUnit: f.text(1, 30, "La unidad"),
  serviceGroup: f.optText(80)
});

function ServiceModal({ service, onClose }) {
  const form = useForm({ code: service?.code || "", name: service?.name || "", description: service?.description || "", defaultUnit: service?.defaultUnit || "", serviceGroup: service?.serviceGroup || "" });
  const mutation = useApiMutation((payload) => (service ? servicesApi.update(service.id, payload) : servicesApi.create(payload)), { invalidate: [qk.services], onSuccess: onClose });
  const submit = useFormSubmit(form, serviceSchema, mutation, (data) => {
    if (!service) return data;
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => (service[k] ?? null) !== v));
    if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
    return changed;
  });
  return (
    <Modal open size="lg" title={service ? `Editar servicio · ${service.code}` : "Nuevo servicio"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="service-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="service-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="code" label="Código" required maxLength={40} hint="Ej. PERF-6PULG. Se guarda en mayúsculas." />
          <TextField form={form} name="serviceGroup" label="Categoría / grupo" maxLength={80} hint="Ej. Perforación, Aforo, Equipamiento" />
          <TextField form={form} name="name" label="Nombre" required className="span-2" maxLength={150} />
          <TextField form={form} name="defaultUnit" label="Unidad de medida" required maxLength={30} hint="Ej. m, servicio, pieza, día" />
          <TextAreaField form={form} name="description" label="Descripción" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

const rateSchema = z.object({
  unit: f.text(1, 30, "La unidad"),
  unitPrice: f.number(0, 999999999999.99),
  validFrom: f.date("La fecha inicial"),
  validTo: f.optDate(),
  notes: f.optText(255)
}).refine((v) => !v.validTo || v.validTo >= v.validFrom, { path: ["validTo"], message: "La vigencia final no puede ser anterior a la inicial." });

function RatesModal({ service, onClose }) {
  const { can } = useAuth();
  const rates = useQuery({ queryKey: [...qk.services, "rates", service.id], queryFn: () => servicesApi.rates(service.id) });
  const form = useForm({ unit: service.defaultUnit, unitPrice: "", validFrom: todayKey(), validTo: "", notes: "" });
  const mutation = useApiMutation((payload) => servicesApi.addRate(service.id, payload), { invalidate: [qk.services], onSuccess: () => form.reset({ unit: service.defaultUnit, unitPrice: "", validFrom: todayKey(), validTo: "", notes: "" }) });
  const submit = useFormSubmit(form, rateSchema, mutation, (data) => ({ ...data, currency: "MXN" }));
  return (
    <Modal open size="lg" title={`Tarifas · ${service.name}`} description="Las vigencias de un mismo servicio no pueden traslaparse." onClose={onClose} busy={mutation.isPending}>
      <div className="stack">
        <DataTable loading={rates.isLoading} error={rates.error} rows={rates.data?.rates}
          empty={<EmptyState title="Sin tarifas" description="Este servicio requiere capturar el precio manualmente en cada cotización." />}
          columns={[
            { key: "unitPrice", header: "Precio unitario", align: "num", render: (r) => formatMoney(r.unitPrice) },
            { key: "unit", header: "Unidad" },
            { key: "validFrom", header: "Desde", render: (r) => formatDate(r.validFrom) },
            { key: "validTo", header: "Hasta", render: (r) => (r.validTo ? formatDate(r.validTo) : "Indefinida") },
            { key: "isEffective", header: "Estado", render: (r) => (Number(r.isEffective) ? <Badge tone="success">Vigente</Badge> : <Badge tone="neutral">No vigente</Badge>) },
            { key: "notes", header: "Notas", render: (r) => r.notes || "—" }
          ]} />
        {can("service_rates.manage") && service.isActive ? (
          <form className="card" onSubmit={submit} noValidate style={{ padding: 16 }}>
            <h3 style={{ marginBottom: 12 }}>Registrar nueva tarifa</h3>
            <FormError form={form} />
            <div className="form-grid cols-3" style={{ marginTop: 8 }}>
              <NumberField form={form} name="unitPrice" label="Precio unitario (MXN)" required min={0} />
              <TextField form={form} name="unit" label="Unidad" required maxLength={30} />
              <TextField form={form} name="notes" label="Notas" maxLength={255} />
              <TextField form={form} name="validFrom" label="Vigente desde" type="date" required />
              <TextField form={form} name="validTo" label="Vigente hasta" type="date" hint="Vacío = sin fecha de término" />
              <div className="field" style={{ justifyContent: "flex-end" }}><Button type="submit" icon={Plus} loading={mutation.isPending}>Agregar tarifa</Button></div>
            </div>
          </form>
        ) : !service.isActive ? <Alert tone="warning">El servicio está inactivo; actívalo para registrar tarifas.</Alert> : null}
      </div>
    </Modal>
  );
}

export default function ServicesPage() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [isActive, setIsActive] = useState("true");
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null);
  const search = useDebounced(q);
  useEffect(() => setPage(1), [search, group, isActive]);

  const query = useQuery({
    queryKey: [...qk.services, "list", { search, group, isActive, page }],
    queryFn: () => servicesApi.list({ q: search || undefined, group: group || undefined, isActive, page, pageSize: 50 }),
    placeholderData: keepPreviousData
  });
  const groups = useQuery({ queryKey: [...qk.services, "groups"], queryFn: () => servicesApi.list({ isActive: "all", pageSize: 100 }), select: (d) => [...new Set(d.services.map((s) => s.serviceGroup).filter(Boolean))].sort() });
  const statusMutation = useApiMutation(({ id, isActive: active }) => servicesApi.setStatus(id, active), { invalidate: [qk.services], onSuccess: () => setModal(null) });

  return (
    <div className="stack-lg">
      <PageHeader title="Catálogo de servicios" description="Servicios que SOIL-MEX cotiza y ejecuta. Un servicio sin tarifa vigente requiere capturar el precio en la cotización."
        actions={<Can permission="services.manage"><Button icon={Plus} onClick={() => setModal({ type: "edit" })}>Nuevo servicio</Button></Can>} />
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="s-q">Buscar</label><input id="s-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, nombre o descripción" /></div>
          <div className="field"><label htmlFor="s-g">Categoría</label>
            <select id="s-g" className="select" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Todas</option>
              {(groups.data || []).map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="s-a">Estado</label>
            <select id="s-a" className="select" value={isActive} onChange={(e) => setIsActive(e.target.value)}>
              <option value="true">Activos</option><option value="false">Inactivos</option><option value="all">Todos</option>
            </select>
          </div>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={query.data?.services}
          empty={<EmptyState title="Sin servicios" />}
          columns={[
            { key: "code", header: "Código", render: (s) => <span className="mono">{s.code}</span> },
            { key: "name", header: "Servicio", render: (s) => <div><div className="cell-title">{s.name}</div>{s.description && <div className="cell-sub" style={{ maxWidth: 420 }}>{s.description}</div>}</div> },
            { key: "serviceGroup", header: "Categoría", render: (s) => s.serviceGroup || "—" },
            { key: "defaultUnit", header: "Unidad" },
            { key: "price", header: "Tarifa vigente", align: "num", render: (s) => (s.currentUnitPrice != null ? formatMoney(s.currentUnitPrice) : <Badge tone="warning">Precio manual</Badge>) },
            { key: "rateCount", header: "Tarifas", align: "num" },
            { key: "isActive", header: "Estado", render: (s) => <Badge tone={s.isActive ? "success" : "neutral"}>{s.isActive ? "Activo" : "Inactivo"}</Badge> },
            { key: "actions", header: "", className: "actions", render: (s) => (
              <>
                <Button size="sm" variant="ghost" icon={BadgeDollarSign} onClick={() => setModal({ type: "rates", service: s })}>Tarifas</Button>
                {can("services.manage") && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal({ type: "edit", service: s })} aria-label="Editar" />}
                {can("services.manage") && <Button size="sm" variant="ghost" icon={Power} onClick={() => setModal({ type: "status", service: s })} aria-label={s.isActive ? "Desactivar" : "Activar"} />}
              </>
            ) }
          ]} />
        <Pagination pagination={query.data?.pagination} onPage={setPage} />
      </Card>
      {modal?.type === "edit" && <ServiceModal service={modal.service} onClose={() => setModal(null)} />}
      {modal?.type === "rates" && <RatesModal service={modal.service} onClose={() => setModal(null)} />}
      <ConfirmDialog open={modal?.type === "status"} title={modal?.service?.isActive ? "Desactivar servicio" : "Activar servicio"}
        message={modal?.service?.isActive ? "Un servicio inactivo no podrá agregarse a nuevas cotizaciones ni órdenes de trabajo." : "El servicio volverá a estar disponible."}
        tone={modal?.service?.isActive ? "danger" : "success"} confirmLabel={modal?.service?.isActive ? "Desactivar" : "Activar"} busy={statusMutation.isPending}
        onClose={() => setModal(null)} onConfirm={() => statusMutation.mutate({ id: modal.service.id, isActive: !modal.service.isActive })} />
    </div>
  );
}
