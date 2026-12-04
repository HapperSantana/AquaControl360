import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
import { ArrowRight, BookOpenText, MapPin, Plus } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Button, Card, ConfirmDialog, DataTable, EmptyState, FormError, Modal, SelectField, StatusBadge, TextAreaField, TextField,
  f, useApiMutation, useForm, useFormSubmit
} from "../ui/index.js";
import { WORK_ORDER_STATUS, WORK_ORDER_TRANSITIONS, statusMeta } from "../../lib/domain.js";
import { formatDateTime } from "../../lib/format.js";
import { qk, useManagerOptions, useProjectWells, useServiceOptions, useWorkOrders } from "../../lib/queries.js";

const schema = z.object({
  serviceId: f.id("Selecciona el servicio."),
  wellId: f.optId(),
  title: f.text(2, 180, "El título"),
  plannedStart: f.optDateTime(),
  plannedEnd: f.optDateTime(),
  assignedUserId: f.optId(),
  notes: f.optText(12000)
}).refine((v) => !v.plannedStart || !v.plannedEnd || v.plannedEnd >= v.plannedStart, { path: ["plannedEnd"], message: "El término no puede ser anterior al inicio." });

function CreateWorkOrderModal({ projectId, onClose }) {
  const services = useServiceOptions();
  const wells = useProjectWells(projectId);
  const managers = useManagerOptions();
  const form = useForm({ serviceId: "", wellId: "", title: "", plannedStart: "", plannedEnd: "", assignedUserId: "", notes: "" });
  const mutation = useApiMutation((payload) => operationsApi.createWorkOrder(projectId, payload), {
    invalidate: [qk.operations(projectId), qk.project(projectId), qk.projects],
    success: (d) => `Orden ${d.workOrderNumber} creada en estado Pendiente.`,
    onSuccess: onClose
  });
  const submit = useFormSubmit(form, schema, mutation);
  return (
    <Modal open size="lg" title="Nueva orden de trabajo" onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="wo-form" loading={mutation.isPending}>Crear orden</Button></>}>
      <form id="wo-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="serviceId" label="Servicio" required className="span-2"
            options={(services.data || []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
            onValueChange={(value) => { if (!form.values.title) form.set("title", (services.data || []).find((s) => String(s.id) === value)?.name || ""); }} />
          <TextField form={form} name="title" label="Título" required className="span-2" maxLength={180} />
          <SelectField form={form} name="wellId" label="Pozo" placeholder="Sin pozo asignado"
            options={(wells.data || []).map((w) => ({ value: w.id, label: `${w.wellCode}${w.name ? ` · ${w.name}` : ""}` }))} hint="Necesario para registrar bitácoras de perforación." />
          {managers.data ? (
            <SelectField form={form} name="assignedUserId" label="Responsable" placeholder="Sin asignar" options={managers.data.map((u) => ({ value: u.id, label: u.full_name }))} />
          ) : <div />}
          <TextField form={form} name="plannedStart" label="Inicio programado" type="datetime-local" />
          <TextField form={form} name="plannedEnd" label="Término programado" type="datetime-local" />
          <TextAreaField form={form} name="notes" label="Observaciones" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

function AssignWellModal({ order, projectId, onClose }) {
  const wells = useProjectWells(projectId);
  const form = useForm({ wellId: "" });
  const mutation = useApiMutation((payload) => operationsApi.assignWorkOrderWell(order.id, payload.wellId), { invalidate: [qk.operations(projectId), qk.project(projectId)], onSuccess: onClose });
  const submit = useFormSubmit(form, z.object({ wellId: f.id("Selecciona el pozo.") }), mutation);
  return (
    <Modal open title={`Asignar pozo · ${order.workOrderNumber}`} description="Solo es posible en órdenes pendientes." onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="wo-well" loading={mutation.isPending}>Asignar</Button></>}>
      <form id="wo-well" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <SelectField form={form} name="wellId" label="Pozo" required options={(wells.data || []).map((w) => ({ value: w.id, label: w.wellCode }))} />
      </form>
    </Modal>
  );
}

const ACTION_LABEL = { SCHEDULED: "Programar", IN_PROGRESS: "Iniciar", PAUSED: "Pausar", COMPLETED: "Concluir", CANCELLED: "Cancelar" };

/** Órdenes de trabajo de un proyecto con sus transiciones permitidas. */
export function WorkOrdersPanel({ projectId, filterWellId }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const orders = useWorkOrders(projectId);
  const wells = useProjectWells(projectId);
  const managers = useManagerOptions();
  const [modal, setModal] = useState(null);
  const statusMutation = useApiMutation(({ id, status }) => operationsApi.setWorkOrderStatus(id, status), { invalidate: [qk.operations(projectId), qk.project(projectId)], onSuccess: () => setModal(null) });

  const wellCode = (id) => (wells.data || []).find((w) => w.id === id)?.wellCode;
  const userName = (id) => (id ? managers.data?.find((u) => u.id === id)?.full_name || `Usuario #${id}` : "—");
  const canManage = can("operations.work_orders.manage");
  const rows = (orders.data || []).filter((o) => !filterWellId || o.wellId === Number(filterWellId));

  return (
    <Card title="Órdenes de trabajo" subtitle="Transiciones: Pendiente → Programada → En ejecución ⇄ En pausa → Concluida" flush
      actions={canManage && !filterWellId ? <Button size="sm" icon={Plus} onClick={() => setModal({ type: "create" })}>Nueva orden</Button> : null}>
      <DataTable loading={orders.isLoading} error={orders.error} onRetry={orders.refetch} rows={rows}
        empty={<EmptyState title="Sin órdenes de trabajo" description="Las órdenes se generan al convertir una cotización o pueden crearse manualmente." />}
        columns={[
          { key: "workOrderNumber", header: "Folio", render: (o) => <div><div className="mono cell-title">{o.workOrderNumber}</div><div className="cell-sub">{o.title}</div></div> },
          { key: "service", header: "Servicio", render: (o) => <span>{o.serviceName}<div className="cell-sub mono">{o.serviceCode}</div></span> },
          { key: "well", header: "Pozo", render: (o) => (o.wellId ? <a href={`/pozos/${o.wellId}`} onClick={(e) => { e.preventDefault(); navigate(`/pozos/${o.wellId}`); }}>{wellCode(o.wellId) || `#${o.wellId}`}</a> : <span className="muted">Sin pozo</span>) },
          { key: "user", header: "Responsable", render: (o) => userName(o.assignedUserId) },
          { key: "planned", header: "Programado", render: (o) => <div className="small nowrap"><div>{formatDateTime(o.plannedStart)}</div><div className="muted">{formatDateTime(o.plannedEnd)}</div></div> },
          { key: "actual", header: "Real", render: (o) => <div className="small nowrap"><div>{formatDateTime(o.actualStart)}</div><div className="muted">{formatDateTime(o.actualEnd)}</div></div> },
          { key: "status", header: "Estado", render: (o) => <StatusBadge map={WORK_ORDER_STATUS} value={o.status} /> },
          { key: "actions", header: "", className: "actions", render: (o) => (
            <div className="row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
              {can("drilling_logs.read") && <Button size="sm" variant="ghost" icon={BookOpenText} onClick={() => navigate(`/operaciones/bitacoras?project=${projectId}&workOrder=${o.id}`)} aria-label="Ver bitácoras" title="Ver bitácoras" />}
              {canManage && o.status === "PENDING" && !o.wellId && <Button size="sm" variant="ghost" icon={MapPin} onClick={() => setModal({ type: "well", order: o })}>Pozo</Button>}
              {canManage && (WORK_ORDER_TRANSITIONS[o.status] || []).map((next) => (
                <Button key={next} size="sm" variant={next === "CANCELLED" ? "ghost" : "secondary"} onClick={() => setModal({ type: "status", order: o, next })}>
                  {ACTION_LABEL[next]}
                </Button>
              ))}
            </div>
          ) }
        ]} />
      {modal?.type === "create" && <CreateWorkOrderModal projectId={projectId} onClose={() => setModal(null)} />}
      {modal?.type === "well" && <AssignWellModal order={modal.order} projectId={projectId} onClose={() => setModal(null)} />}
      <ConfirmDialog open={modal?.type === "status"} title={`${ACTION_LABEL[modal?.next] || ""} orden ${modal?.order?.workOrderNumber || ""}`}
        message={<span>La orden pasará de <strong>{statusMeta(WORK_ORDER_STATUS, modal?.order?.status).label}</strong> <ArrowRight size={12} /> <strong>{statusMeta(WORK_ORDER_STATUS, modal?.next).label}</strong>.{modal?.next === "COMPLETED" || modal?.next === "CANCELLED" ? " Este estado es definitivo." : ""}</span>}
        tone={modal?.next === "CANCELLED" ? "danger" : "primary"} busy={statusMutation.isPending}
        onClose={() => setModal(null)} onConfirm={() => statusMutation.mutate({ id: modal.order.id, status: modal.next })}>
        {modal?.next === "SCHEDULED" && !modal.order.wellId && <Alert tone="info">La orden no tiene pozo asignado. Después de programarla ya no podrá asignarse un pozo (solo se permite en estado Pendiente).</Alert>}
      </ConfirmDialog>
    </Card>
  );
}
