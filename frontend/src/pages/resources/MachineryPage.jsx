import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
import { History, Pencil, Plus } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import {
  Badge, Button, Card, DataTable, EmptyState, FormError, KpiCard, Modal, NumberField, PageHeader, SelectField, StatusBadge, TextField,
  f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { MACHINERY_STATUS, optionsFrom } from "../../lib/domain.js";
import { formatDate, formatDateTime, formatMeters, formatMoney, formatNumber, toDateKey } from "../../lib/format.js";
import { qk, useMachinery } from "../../lib/queries.js";
import { useAllAssignments } from "./useAllAssignments.js";

const FIELDS = ["assetCode", "name", "equipmentType", "brand", "model", "serialNumber", "declaredCapacityM", "fuelType", "acquisitionDate", "acquisitionCost", "status"];
const baseSchema = {
  name: f.text(2, 150, "El nombre"),
  equipmentType: f.text(2, 80, "El tipo de equipo"),
  brand: f.optText(100), model: f.optText(100), serialNumber: f.optText(100),
  declaredCapacityM: f.optNumber(0, 100000), fuelType: f.optText(40),
  acquisitionDate: f.optDate(), acquisitionCost: f.optNumber(0, 999999999999.99)
};

function MachineryModal({ machine, onClose }) {
  const editing = Boolean(machine);
  const form = useForm(Object.fromEntries(FIELDS.map((k) => [k, k === "acquisitionDate" ? toDateKey(machine?.[k]) || "" : machine?.[k] ?? ""])));
  const schema = editing
    ? z.object({ ...baseSchema, status: z.enum(Object.keys(MACHINERY_STATUS)) })
    : z.object({ assetCode: f.text(2, 40, "El código de activo"), ...baseSchema });
  const mutation = useApiMutation((payload) => (editing ? operationsApi.updateMachinery(machine.id, payload) : operationsApi.createMachinery(payload)), { invalidate: [qk.machinery], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (data) => {
    if (!editing) return data;
    const norm = (k, v) => (v == null || v === "" ? null : ["declaredCapacityM", "acquisitionCost"].includes(k) ? Number(v) : k === "acquisitionDate" ? toDateKey(v) : v);
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => norm(k, machine[k]) !== norm(k, v)));
    if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
    return changed;
  });
  const statusOptions = optionsFrom(MACHINERY_STATUS).map((o) => ({ ...o, disabled: o.value === "ASSIGNED" && machine?.status !== "ASSIGNED" }));
  return (
    <Modal open size="lg" title={editing ? `Editar ${machine.assetCode}` : "Registrar maquinaria"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="mach-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="mach-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          {!editing && <TextField form={form} name="assetCode" label="Código de activo" required maxLength={40} />}
          <TextField form={form} name="name" label="Nombre" required maxLength={150} />
          <TextField form={form} name="equipmentType" label="Tipo de equipo" required maxLength={80} hint="Ej. Perforadora, Compresor, Camión" />
          <TextField form={form} name="brand" label="Marca" maxLength={100} />
          <TextField form={form} name="model" label="Modelo" maxLength={100} />
          <TextField form={form} name="serialNumber" label="Número de serie" maxLength={100} />
          <NumberField form={form} name="declaredCapacityM" label="Capacidad declarada" suffix="m" min={0} />
          <TextField form={form} name="fuelType" label="Combustible" maxLength={40} hint="Ej. Diésel" />
          <TextField form={form} name="acquisitionDate" label="Fecha de adquisición" type="date" />
          <NumberField form={form} name="acquisitionCost" label="Costo de adquisición (MXN)" min={0} />
          {editing && (
            <SelectField form={form} name="status" label="Estado" placeholder={null} options={statusOptions}
              hint={machine.status === "ASSIGNED" ? "Libera la asignación desde el proyecto antes de cambiar el estado." : "El estado Asignada solo se establece mediante una asignación."} />
          )}
        </div>
      </form>
    </Modal>
  );
}

function HistoryModal({ machine, history, onClose }) {
  const navigate = useNavigate();
  return (
    <Modal open size="lg" title={`Historial de uso · ${machine.assetCode}`} onClose={onClose}>
      <DataTable rows={history} onRowClick={(a) => navigate(`/proyectos/${a.projectId}?tab=machinery`)}
        empty={<EmptyState title="Sin asignaciones registradas" />}
        columns={[
          { key: "project", header: "Proyecto", render: (a) => <div><div className="mono">{a.project.projectCode}</div><div className="cell-sub">{a.project.name}</div></div> },
          { key: "assignedAt", header: "Asignada", render: (a) => formatDateTime(a.assignedAt) },
          { key: "releasedAt", header: "Liberada", render: (a) => (a.releasedAt ? formatDateTime(a.releasedAt) : <Badge tone="water">Vigente</Badge>) },
          { key: "meter", header: "Horómetro", align: "num", render: (a) => `${formatNumber(a.initialHourMeter)} → ${formatNumber(a.finalHourMeter)}` }
        ]} />
    </Modal>
  );
}

export default function MachineryPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const machinery = useMachinery();
  const all = useAllAssignments();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [modal, setModal] = useState(null);
  const current = (id) => all.machinery.find((a) => a.machineryId === id && !a.releasedAt);
  const rows = (machinery.data || []).filter((m) => (!status || m.status === status) && (!q || `${m.assetCode} ${m.name} ${m.brand || ""} ${m.model || ""} ${m.serialNumber || ""}`.toLowerCase().includes(q.toLowerCase())));
  const count = (s) => (machinery.data || []).filter((m) => m.status === s).length;

  return (
    <div className="stack-lg">
      <PageHeader title="Maquinaria" description="Catálogo de equipos, su disponibilidad y asignaciones a proyectos."
        actions={<Can permission="machinery.manage"><Button icon={Plus} onClick={() => setModal({ type: "edit" })}>Registrar maquinaria</Button></Can>} />
      <div className="kpi-grid">
        {Object.entries(MACHINERY_STATUS).map(([key, meta]) => (
          <KpiCard key={key} label={meta.label} value={count(key)} tone={meta.tone === "neutral" ? "info" : meta.tone} loading={machinery.isLoading} onClick={() => setStatus(status === key ? "" : key)} />
        ))}
      </div>
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="m-q">Buscar</label><input id="m-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, nombre, marca, modelo o serie" /></div>
          <div className="field"><label htmlFor="m-s">Estado</label>
            <select id="m-s" className="select" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos</option>{optionsFrom(MACHINERY_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          </div>
        </div>
        <DataTable loading={machinery.isLoading} error={machinery.error} onRetry={machinery.refetch} rows={rows}
          empty={<EmptyState title="Sin maquinaria" />}
          columns={[
            { key: "asset", header: "Equipo", render: (m) => <div><div className="cell-title">{m.name}</div><div className="cell-sub mono">{m.assetCode}</div></div> },
            { key: "equipmentType", header: "Tipo" },
            { key: "brand", header: "Marca / modelo", render: (m) => <div><div>{[m.brand, m.model].filter(Boolean).join(" ") || "—"}</div><div className="cell-sub">{m.serialNumber ? `S/N ${m.serialNumber}` : ""}</div></div> },
            { key: "declaredCapacityM", header: "Capacidad", align: "num", render: (m) => formatMeters(m.declaredCapacityM) },
            { key: "fuelType", header: "Combustible", render: (m) => m.fuelType || "—" },
            { key: "status", header: "Estado", render: (m) => <StatusBadge map={MACHINERY_STATUS} value={m.status} /> },
            { key: "assignment", header: "Asignación vigente", render: (m) => {
              const a = current(m.id);
              if (all.loading) return <span className="muted small">…</span>;
              return a ? <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/proyectos/${a.projectId}?tab=machinery`)}>{a.project.projectCode} · desde {formatDate(a.assignedAt)}</button> : <span className="muted small">{m.status === "AVAILABLE" ? "Disponible" : "—"}</span>;
            } },
            { key: "acquisitionCost", header: "Costo adq.", align: "num", render: (m) => formatMoney(m.acquisitionCost) },
            { key: "actions", header: "", className: "actions", render: (m) => (
              <>
                <Button size="sm" variant="ghost" icon={History} onClick={() => setModal({ type: "history", machine: m })} aria-label="Historial" title="Historial de uso" />
                {can("machinery.manage") && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal({ type: "edit", machine: m })} aria-label="Editar" />}
              </>
            ) }
          ]} />
      </Card>
      {modal?.type === "edit" && <MachineryModal machine={modal.machine} onClose={() => setModal(null)} />}
      {modal?.type === "history" && <HistoryModal machine={modal.machine} history={all.machinery.filter((a) => a.machineryId === modal.machine.id)} onClose={() => setModal(null)} />}
    </div>
  );
}
