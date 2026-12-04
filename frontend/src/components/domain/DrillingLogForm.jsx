import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { CheckCircle2, Info } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import {
  Alert, Button, DataTable, FormError, Modal, NumberField, SelectField, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../ui/index.js";
import { PROJECT_STATUS, SHIFTS, SHIFT_LABEL, statusMeta } from "../../lib/domain.js";
import { formatDate, formatHours, formatMeters, toDateKey, todayKey } from "../../lib/format.js";
import { qk, useAssignments, useDrillingLogs, useDrillingMethods, useProjectWells, useWorkOrders } from "../../lib/queries.js";
import { isActiveEmployeeAssignment } from "./AssignmentsPanel.jsx";

const toMinutes = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

const schema = z.object({
  workOrderId: f.id("Selecciona la orden de trabajo."),
  wellId: f.id("Selecciona el pozo."),
  machineryId: f.id("Selecciona la maquinaria."),
  methodId: f.id("Selecciona el método de perforación."),
  supervisorEmployeeId: f.optId(),
  logDate: f.date("La fecha"),
  shiftCode: f.text(1, 20, "El turno"),
  depthStartM: f.number(0, 100000),
  depthEndM: f.number(0, 100000),
  startTime: f.optTime(),
  endTime: f.optTime(),
  downtimeHours: f.number(0, 24),
  downtimeReason: f.optText(4000),
  notes: f.optText(12000)
}).superRefine((v, ctx) => {
  if (Boolean(v.startTime) !== Boolean(v.endTime)) ctx.addIssue({ code: "custom", path: ["endTime"], message: "Indica hora inicial y final juntas." });
  if (v.depthEndM < v.depthStartM) ctx.addIssue({ code: "custom", path: ["depthEndM"], message: "La profundidad final no puede ser menor a la inicial." });
  if (v.startTime && v.endTime) {
    const gross = (toMinutes(v.endTime) - toMinutes(v.startTime)) / 60;
    if (gross < 0) ctx.addIssue({ code: "custom", path: ["endTime"], message: "La hora final no puede ser anterior a la inicial en un mismo turno." });
    else if (v.downtimeHours > gross) ctx.addIssue({ code: "custom", path: ["downtimeHours"], message: "La inactividad supera la duración del turno." });
  }});

/** Calcula la profundidad inicial esperada igual que el backend. */
export function expectedStartDepth(logs, well, wellId, logDate) {
  const previous = (logs || [])
    .filter((log) => log.wellId === Number(wellId) && toDateKey(log.logDate) <= logDate)
    .sort((a, b) => (toDateKey(b.logDate).localeCompare(toDateKey(a.logDate))) || b.id - a.id)[0];
  if (previous) return { depth: Number(previous.depthEndM), source: `bitácora del ${formatDate(previous.logDate)} (${SHIFT_LABEL[previous.shiftCode] || previous.shiftCode})` };
  return { depth: Number(well?.actualDepthM || 0), source: "profundidad real registrada del pozo" };
}

/**
 * Registro de bitácora (POST /operations/projects/:id/drilling-logs).
 * Solo ofrece combinaciones que el backend acepta: proyecto IN_PROGRESS,
 * pozo DRILLING, OT IN_PROGRESS del mismo pozo, maquinaria con asignación
 * vigente y supervisor asignado a la fecha.
 */
export function DrillingLogFormModal({ project, initialWellId, initialWorkOrderId, onClose }) {
  const projectId = project.id;
  const wells = useProjectWells(projectId);
  const orders = useWorkOrders(projectId);
  const assignments = useAssignments(projectId);
  const methods = useDrillingMethods();
  const logs = useDrillingLogs(projectId);
  const [result, setResult] = useState(null);

  const form = useForm({
    workOrderId: initialWorkOrderId ? String(initialWorkOrderId) : "", wellId: initialWellId ? String(initialWellId) : "", machineryId: "", methodId: "",
    supervisorEmployeeId: "", logDate: todayKey(), shiftCode: "DAY", depthStartM: "", depthEndM: "", startTime: "", endTime: "",
    downtimeHours: "0", downtimeReason: "", notes: ""
  });
  const v = form.values;

  const drillingWells = (wells.data || []).filter((w) => w.status === "DRILLING");
  const activeOrders = (orders.data || []).filter((o) => o.status === "IN_PROGRESS" && (!v.wellId || !o.wellId || o.wellId === Number(v.wellId)));
  const activeMachinery = (assignments.data?.machineryAssignments || []).filter((a) => !a.releasedAt && (!v.workOrderId || !a.workOrderId || a.workOrderId === Number(v.workOrderId)));
  const supervisors = [...new Map((assignments.data?.employeeAssignments || []).filter((a) => isActiveEmployeeAssignment(a, v.logDate)).map((a) => [a.employeeId, a])).values()];
  const selectedWell = (wells.data || []).find((w) => w.id === Number(v.wellId));
  const expected = useMemo(() => (v.wellId ? expectedStartDepth(logs.data, selectedWell, v.wellId, v.logDate) : null), [logs.data, selectedWell, v.wellId, v.logDate]);

  // Rellena la profundidad inicial con la continuidad calculada.
  useEffect(() => {
    if (expected) form.set("depthStartM", String(expected.depth));
  }, [expected?.depth]);  

  // Si la OT elegida tiene pozo, se fija el pozo.
  useEffect(() => {
    const order = (orders.data || []).find((o) => o.id === Number(v.workOrderId));
    if (order?.wellId && String(order.wellId) !== v.wellId) form.set("wellId", String(order.wellId));
  }, [v.workOrderId]);  

  const meters = v.depthStartM !== "" && v.depthEndM !== "" ? Number(v.depthEndM) - Number(v.depthStartM) : null;
  const effective = v.startTime && v.endTime ? (toMinutes(v.endTime) - toMinutes(v.startTime)) / 60 - Number(v.downtimeHours || 0) : null;
  const continuityBroken = expected && v.depthStartM !== "" && Math.abs(expected.depth - Number(v.depthStartM)) > 0.01;

  const blockers = [];
  if (project.status !== "IN_PROGRESS") blockers.push(`El proyecto está en «${statusMeta(PROJECT_STATUS, project.status).label}». Debe estar En ejecución.`);
  if (!wells.isLoading && !drillingWells.length) blockers.push("No hay pozos en estado En perforación. Cambia el estado del pozo a DRILLING.");
  if (!orders.isLoading && !(orders.data || []).some((o) => o.status === "IN_PROGRESS")) blockers.push("No hay órdenes de trabajo En ejecución.");
  if (!assignments.isLoading && !(assignments.data?.machineryAssignments || []).some((a) => !a.releasedAt)) blockers.push("No hay maquinaria con asignación vigente en el proyecto.");

  const mutation = useApiMutation((payload) => operationsApi.createDrillingLog(projectId, payload), {
    invalidate: [qk.operations(projectId), qk.projects, qk.wells, qk.finance],
    success: (d) => `Bitácora registrada: ${formatMeters(d.metersDrilled)} perforados.`,
    onSuccess: (data) => setResult(data)
  });
  const submit = useFormSubmit(form, schema, mutation, (d) => {
    const out = { ...d };
    ["startTime", "endTime", "supervisorEmployeeId"].forEach((k) => { if (out[k] === null) delete out[k]; });
    return out;
  });

  if (result) {
    return (
      <Modal open title="Bitácora registrada" onClose={onClose}
        footer={<Button onClick={onClose}>Cerrar</Button>}>
        <div className="stack">
          <Alert tone="success" title="Registro confirmado por el servidor">La profundidad real del pozo se actualizó automáticamente.</Alert>
          <div className="kpi-grid">
            <div className="kpi tone-water"><span className="kpi-label">Metros perforados</span><span className="kpi-value">{formatMeters(result.metersDrilled)}</span></div>
            <div className="kpi tone-success"><span className="kpi-label">Horas efectivas</span><span className="kpi-value">{formatHours(result.effectiveHours)}</span></div>
          </div>
          <p className="muted small">Folio de bitácora #{result.drillingLogId}. Puedes registrar incidentes desde el historial.</p>
        </div>
      </Modal>
    );
  }

  const wellLogs = (logs.data || []).filter((l) => l.wellId === Number(v.wellId)).slice(0, 5);

  return (
    <Modal open size="xl" title="Nueva bitácora de perforación" description={`${project.projectCode} · ${project.name}`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="dl-form" loading={mutation.isPending} disabled={blockers.length > 0}>Registrar bitácora</Button></>}>
      <form id="dl-form" className="stack" onSubmit={submit} noValidate>
        {blockers.length > 0 && (
          <Alert tone="warning" title="No se cumplen las condiciones operativas para registrar perforación">
            <ul>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          </Alert>
        )}
        <FormError form={form} />
        <div className="form-grid cols-3">
          <div className="form-section-title">Contexto operativo</div>
          <SelectField form={form} name="wellId" label="Pozo (en perforación)" required
            options={drillingWells.map((w) => ({ value: w.id, label: `${w.wellCode}${w.name ? ` · ${w.name}` : ""} — ${formatMeters(w.actualDepthM ?? 0)}` }))} />
          <SelectField form={form} name="workOrderId" label="Orden de trabajo (en ejecución)" required
            options={activeOrders.map((o) => ({ value: o.id, label: `${o.workOrderNumber} · ${o.title}` }))} />
          <SelectField form={form} name="machineryId" label="Maquinaria asignada" required
            options={activeMachinery.map((a) => ({ value: a.machineryId, label: `${a.assetCode} · ${a.machineryName}` }))} />
          <SelectField form={form} name="methodId" label="Método de perforación" required options={(methods.data || []).map((m) => ({ value: m.id, label: m.name }))} />
          <SelectField form={form} name="supervisorEmployeeId" label="Supervisor" placeholder="Sin supervisor"
            options={supervisors.map((a) => ({ value: a.employeeId, label: `${a.employeeName}${a.assignedRole ? ` · ${a.assignedRole}` : ""}` }))}
            hint="Solo personal con asignación vigente en la fecha." />
          <div />
          <TextField form={form} name="logDate" label="Fecha" type="date" required max={todayKey()} />
          <SelectField form={form} name="shiftCode" label="Turno" placeholder={null} options={SHIFTS} />
          <div />

          <div className="form-section-title">Avance de perforación</div>
          <NumberField form={form} name="depthStartM" label="Profundidad inicial" required suffix="m" min={0}
            hint={expected ? `Continúa desde ${formatMeters(expected.depth)} (${expected.source}).` : "Selecciona el pozo para calcular la continuidad."} />
          <NumberField form={form} name="depthEndM" label="Profundidad final" required suffix="m" min={0} />
          <div className="field">
            <label>Metros perforados</label>
            <div className="input" style={{ display: "flex", alignItems: "center", background: "var(--teal-50)", fontWeight: 700 }}>{meters != null && meters >= 0 ? formatMeters(meters) : "—"}</div>
            <span className="hint">El servidor calcula y guarda el valor definitivo.</span>
          </div>
          {continuityBroken && <div className="span-all"><Alert tone="warning">La profundidad inicial no coincide con la continuidad esperada ({formatMeters(expected.depth)}). El servidor rechazará el registro.</Alert></div>}

          <div className="form-section-title">Jornada</div>
          <TextField form={form} name="startTime" label="Hora de inicio" type="time" />
          <TextField form={form} name="endTime" label="Hora de término" type="time" />
          <div className="field">
            <label>Horas efectivas (estimado)</label>
            <div className="input" style={{ display: "flex", alignItems: "center", background: "var(--gray-100)", fontWeight: 600 }}>{effective != null && effective >= 0 ? formatHours(effective) : "—"}</div>
          </div>
          <NumberField form={form} name="downtimeHours" label="Horas de interrupción" suffix="h" min={0} max={24} />
          <TextField form={form} name="downtimeReason" label="Motivo de interrupción" className="span-2" maxLength={4000} />
          <TextAreaField form={form} name="notes" label="Observaciones" className="span-all" />
        </div>

        {v.wellId && (
          <div className="card" style={{ background: "var(--gray-50)" }}>
            <div className="card-header"><h3 className="row" style={{ gap: 6 }}><Info size={15} /> Continuidad del pozo · últimas jornadas</h3></div>
            <DataTable rows={wellLogs} loading={logs.isLoading}
              empty={<div className="state"><p>Sin bitácoras previas: la perforación inicia en {formatMeters(selectedWell?.actualDepthM ?? 0)}.</p></div>}
              columns={[
                { key: "logDate", header: "Fecha", render: (l) => formatDate(l.logDate) },
                { key: "shift", header: "Turno", render: (l) => SHIFT_LABEL[l.shiftCode] || l.shiftCode },
                { key: "range", header: "Intervalo", align: "num", render: (l) => `${formatMeters(l.depthStartM)} → ${formatMeters(l.depthEndM)}` },
                { key: "metersDrilled", header: "Perforado", align: "num", render: (l) => formatMeters(l.metersDrilled) },
                { key: "ok", header: "", render: () => <CheckCircle2 size={14} color="var(--green-600)" aria-label="Registrada" /> }
              ]} />
          </div>
        )}
      </form>
    </Modal>
  );
}
