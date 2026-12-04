import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { AlertTriangle, ChevronDown, ChevronRight, Plus } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Badge, Button, Card, DataTable, EmptyState, FormError, Modal, SelectField, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../ui/index.js";
import { INCIDENT_TYPES, SHIFTS, SHIFT_LABEL } from "../../lib/domain.js";
import { formatDate, formatDateTime, formatHours, formatMeters, formatNumber, formatTime, toDateKey } from "../../lib/format.js";
import { qk, useDrillingLogs } from "../../lib/queries.js";
import { DrillingLogFormModal } from "./DrillingLogForm.jsx";

const incidentSchema = z.object({
  incidentType: f.text(2, 80, "El tipo de incidente"),
  description: f.text(3, 12000, "La descripción"),
  startedAt: f.optDateTime(),
  endedAt: f.optDateTime(),
  resolution: f.optText(12000)
}).refine((v) => !v.startedAt || !v.endedAt || v.endedAt >= v.startedAt, { path: ["endedAt"], message: "La finalización no puede ser anterior al inicio." });

export function IncidentFormModal({ log, projectId, onClose }) {
  const date = toDateKey(log.logDate);
  const form = useForm({ incidentType: INCIDENT_TYPES[0], description: "", startedAt: `${date}T${(log.startTime || "08:00").slice(0, 5)}`, endedAt: "", resolution: "" });
  const mutation = useApiMutation((payload) => operationsApi.createIncident(log.id, payload), { invalidate: [qk.operations(projectId), ["operations", "incidents"]], onSuccess: onClose });
  const submit = useFormSubmit(form, incidentSchema, mutation);
  return (
    <Modal open size="lg" title="Registrar incidente" description={`Bitácora del ${formatDate(log.logDate)} · ${log.wellCode} · ${log.workOrderNumber}`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="inc-form" loading={mutation.isPending}>Registrar</Button></>}>
      <form id="inc-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="incidentType" label="Tipo de incidente" required placeholder={null} options={INCIDENT_TYPES.map((t) => ({ value: t, label: t }))} />
          <div />
          <TextField form={form} name="startedAt" label="Inicio" type="datetime-local" />
          <TextField form={form} name="endedAt" label="Finalización" type="datetime-local" />
          <TextAreaField form={form} name="description" label="Descripción" required className="span-all" />
          <TextAreaField form={form} name="resolution" label="Resolución" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

function IncidentList({ logId }) {
  const query = useQuery({ queryKey: ["operations", "incidents", String(logId)], queryFn: () => operationsApi.incidents(logId), select: (d) => d.incidents });
  if (query.isLoading) return <span className="muted small">Cargando incidentes…</span>;
  if (query.isError) return <span className="error small">{query.error.message}</span>;
  if (!query.data.length) return <span className="muted small">Sin incidentes registrados en esta jornada.</span>;
  return (
    <ul style={{ margin: 0, paddingLeft: 18 }} className="small">
      {query.data.map((i) => (
        <li key={i.id}><strong>{i.incidentType}</strong> · {formatDateTime(i.startedAt)} → {formatDateTime(i.endedAt)} — {i.description}{i.resolution ? ` · Resolución: ${i.resolution}` : ""}</li>
      ))}
    </ul>
  );
}

/**
 * Historial de bitácoras de un proyecto. El backend entrega todas las
 * bitácoras del proyecto; los filtros adicionales se aplican sobre esos datos.
 */
export function DrillingLogsPanel({ project, fixedWellId, initialWorkOrderId }) {
  const { can } = useAuth();
  const logs = useDrillingLogs(project.id);
  const [filters, setFilters] = useState({ wellId: fixedWellId ? String(fixedWellId) : "", machineryId: "", shiftCode: "", from: "", to: "", workOrderId: initialWorkOrderId ? String(initialWorkOrderId) : "" });
  const [expanded, setExpanded] = useState(null);
  const [modal, setModal] = useState(null);

  const options = useMemo(() => {
    const data = logs.data || [];
    const uniq = (pairs) => [...new Map(pairs).entries()].map(([value, label]) => ({ value: String(value), label }));
    return {
      wells: uniq(data.map((l) => [l.wellId, l.wellCode])),
      machinery: uniq(data.map((l) => [l.machineryId, l.machineryName])),
      orders: uniq(data.map((l) => [l.workOrderId, l.workOrderNumber]))
    };
  }, [logs.data]);

  const rows = (logs.data || []).filter((l) => {
    const d = toDateKey(l.logDate);
    return (!filters.wellId || String(l.wellId) === filters.wellId)
      && (!filters.machineryId || String(l.machineryId) === filters.machineryId)
      && (!filters.workOrderId || String(l.workOrderId) === filters.workOrderId)
      && (!filters.shiftCode || l.shiftCode === filters.shiftCode)
      && (!filters.from || d >= filters.from)
      && (!filters.to || d <= filters.to);
  });
  const totals = rows.reduce((acc, l) => ({ meters: acc.meters + Number(l.metersDrilled || 0), hours: acc.hours + Number(l.effectiveHours || 0), downtime: acc.downtime + Number(l.downtimeHours || 0) }), { meters: 0, hours: 0, downtime: 0 });
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));

  return (
    <Card title="Bitácoras de perforación" subtitle={`${rows.length} jornada(s) · ${formatMeters(totals.meters)} · ${formatHours(totals.hours)} efectivas · ${formatHours(totals.downtime)} de interrupción`} flush
      actions={can("drilling_logs.create") ? <Button size="sm" icon={Plus} onClick={() => setModal({ type: "log" })}>Nueva bitácora</Button> : null}>
      <div className="toolbar">
        {!fixedWellId && (
          <div className="field"><label htmlFor="fl-w">Pozo</label>
            <select id="fl-w" className="select" value={filters.wellId} onChange={set("wellId")}><option value="">Todos</option>{options.wells.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          </div>
        )}
        <div className="field"><label htmlFor="fl-m">Maquinaria</label>
          <select id="fl-m" className="select" value={filters.machineryId} onChange={set("machineryId")}><option value="">Todas</option>{options.machinery.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        </div>
        <div className="field"><label htmlFor="fl-o">Orden</label>
          <select id="fl-o" className="select" value={filters.workOrderId} onChange={set("workOrderId")}><option value="">Todas</option>{options.orders.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        </div>
        <div className="field"><label htmlFor="fl-s">Turno</label>
          <select id="fl-s" className="select" value={filters.shiftCode} onChange={set("shiftCode")}><option value="">Todos</option>{SHIFTS.map((o) => <option key={o.value} value={o.value}>{SHIFT_LABEL[o.value]}</option>)}</select>
        </div>
        <div className="field"><label htmlFor="fl-f">Desde</label><input id="fl-f" type="date" className="input" value={filters.from} onChange={set("from")} /></div>
        <div className="field"><label htmlFor="fl-t">Hasta</label><input id="fl-t" type="date" className="input" value={filters.to} onChange={set("to")} /></div>
      </div>
      <DataTable loading={logs.isLoading} error={logs.error} onRetry={logs.refetch}
        rows={rows.flatMap((l) => (expanded === l.id ? [l, { ...l, __detail: true }] : [l]))}
        rowKey={(r) => (r.__detail ? `d${r.id}` : r.id)}
        empty={<EmptyState title="Sin bitácoras" description="No hay jornadas registradas con los filtros seleccionados." />}
        columns={[
          { key: "toggle", header: "", render: (l) => (l.__detail ? null : <Button size="sm" variant="ghost" icon={expanded === l.id ? ChevronDown : ChevronRight} onClick={() => setExpanded(expanded === l.id ? null : l.id)} aria-label="Ver detalle" />) },
          { key: "logDate", header: "Fecha / turno", render: (l) => (l.__detail ? null : <div><div className="cell-title">{formatDate(l.logDate)}</div><div className="cell-sub">{SHIFT_LABEL[l.shiftCode] || l.shiftCode} · {formatTime(l.startTime)}–{formatTime(l.endTime)}</div></div>) },
          { key: "well", header: "Pozo / OT", render: (l) => (l.__detail ? (
            <div className="stack" style={{ gap: 8, minWidth: 320 }}>
              {l.notes && <div className="small"><strong>Observaciones:</strong> {l.notes}</div>}
              {l.downtimeReason && <div className="small"><strong>Motivo de interrupción:</strong> {l.downtimeReason}</div>}
              <div className="row between"><strong className="small row" style={{ gap: 4 }}><AlertTriangle size={13} /> Incidentes</strong>
                {can("drilling_logs.create") && <Button size="sm" variant="secondary" icon={Plus} onClick={() => setModal({ type: "incident", log: l })}>Registrar incidente</Button>}</div>
              <IncidentList logId={l.id} />
            </div>
          ) : <div><div>{l.wellCode}</div><div className="cell-sub mono">{l.workOrderNumber}</div></div>) },
          { key: "machine", header: "Maquinaria / método", render: (l) => (l.__detail ? null : <div><div>{l.machineryName}</div><div className="cell-sub">{l.drillingMethod}</div></div>) },
          { key: "range", header: "Intervalo", align: "num", render: (l) => (l.__detail ? null : `${formatNumber(l.depthStartM)} → ${formatMeters(l.depthEndM)}`) },
          { key: "metersDrilled", header: "Perforado", align: "num", render: (l) => (l.__detail ? null : <strong>{formatMeters(l.metersDrilled)}</strong>) },
          { key: "hours", header: "Efectivas / inactividad", align: "num", render: (l) => (l.__detail ? null : <span>{formatHours(l.effectiveHours)} <span className="muted">/ {formatHours(l.downtimeHours)}</span></span>) },
          { key: "supervisor", header: "Supervisor", render: (l) => (l.__detail ? null : l.supervisorName || "—") },
          { key: "flag", header: "", render: (l) => (l.__detail ? null : Number(l.downtimeHours) > 0 ? <Badge tone="warning">Con interrupción</Badge> : null) }
        ]} />
      {modal?.type === "log" && <DrillingLogFormModal project={project} initialWellId={fixedWellId || filters.wellId} initialWorkOrderId={filters.workOrderId} onClose={() => setModal(null)} />}
      {modal?.type === "incident" && <IncidentFormModal log={modal.log} projectId={project.id} onClose={() => setModal(null)} />}
    </Card>
  );
}

/** Historial de incidentes de un proyecto (o de un pozo) a partir de sus bitácoras. */
export function IncidentsPanel({ project, wellId }) {
  const { can } = useAuth();
  const logs = useDrillingLogs(project.id);
  const [modal, setModal] = useState(null);
  const scoped = (logs.data || []).filter((l) => !wellId || l.wellId === Number(wellId));
  const incidentQueries = useQueries({
    queries: scoped.map((log) => ({ queryKey: ["operations", "incidents", String(log.id)], queryFn: () => operationsApi.incidents(log.id), select: (d) => d.incidents }))
  });
  const loading = logs.isLoading || incidentQueries.some((q) => q.isLoading);
  const rows = incidentQueries.flatMap((q, index) => (q.data || []).map((incident) => ({ ...incident, log: scoped[index] })));
  const durationHours = (i) => (i.startedAt && i.endedAt ? (new Date(i.endedAt) - new Date(i.startedAt)) / 3600000 : null);
  const [logId, setLogId] = useState("");

  return (
    <Card title="Incidentes operativos" subtitle={`${rows.length} incidente(s) registrados`} flush
      actions={can("drilling_logs.create") && scoped.length ? (
        <div className="row">
          <select className="select" style={{ height: 30, width: 260 }} value={logId} onChange={(e) => setLogId(e.target.value)} aria-label="Bitácora relacionada">
            <option value="">Bitácora relacionada…</option>
            {scoped.map((l) => <option key={l.id} value={l.id}>{formatDate(l.logDate)} · {l.wellCode} · {SHIFT_LABEL[l.shiftCode] || l.shiftCode}</option>)}
          </select>
          <Button size="sm" icon={Plus} disabled={!logId} onClick={() => setModal({ log: scoped.find((l) => String(l.id) === logId) })}>Registrar</Button>
        </div>
      ) : null}>
      <DataTable loading={loading} error={logs.error} rows={rows}
        empty={<EmptyState title="Sin incidentes" description={scoped.length ? "No se han reportado incidentes en las bitácoras." : "Los incidentes se registran sobre una bitácora de perforación."} />}
        columns={[
          { key: "incidentType", header: "Tipo", render: (i) => <span className="cell-title">{i.incidentType}</span> },
          { key: "description", header: "Descripción", render: (i) => <div style={{ maxWidth: 380 }}>{i.description}{i.resolution && <div className="cell-sub">Resolución: {i.resolution}</div>}</div> },
          { key: "period", header: "Inicio / fin", render: (i) => <div className="small nowrap"><div>{formatDateTime(i.startedAt)}</div><div className="muted">{formatDateTime(i.endedAt)}</div></div> },
          { key: "duration", header: "Duración", align: "num", render: (i) => formatHours(durationHours(i)) },
          { key: "log", header: "Bitácora", render: (i) => <div className="small"><div>{formatDate(i.log.logDate)} · {i.log.wellCode}</div><div className="muted mono">{i.log.workOrderNumber}</div></div> }
        ]} />
      {modal && <IncidentFormModal log={modal.log} projectId={project.id} onClose={() => setModal(null)} />}
    </Card>
  );
}
