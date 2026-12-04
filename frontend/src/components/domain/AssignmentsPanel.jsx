import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { LogOut, Plus, UserMinus } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Badge, Button, Card, DataTable, EmptyState, FormError, Modal, NumberField, SelectField, StatusBadge, TextAreaField, TextField,
  f, useApiMutation, useForm, useFormSubmit
} from "../ui/index.js";
import { ATTENDANCE_STATUS, MACHINERY_STATUS, SHIFTS, SHIFT_LABEL, optionsFrom, statusMeta } from "../../lib/domain.js";
import { formatDate, formatDateTime, formatHours, formatNumber, nowDateTimeInput, toDateKey, todayKey, formatTime } from "../../lib/format.js";
import { qk, useAssignments, useEmployees, useMachinery, useWorkOrders } from "../../lib/queries.js";

const isActiveEmployeeAssignment = (a, date = todayKey()) => toDateKey(a.startDate) <= date && (!a.endDate || toDateKey(a.endDate) >= date);

/* ----------------------------- Maquinaria ----------------------------- */
const assignMachinerySchema = z.object({
  machineryId: f.id("Selecciona la maquinaria."),
  workOrderId: f.optId(),
  assignedAt: f.optDateTime(),
  initialHourMeter: f.optNumber(0, 999999999),
  notes: f.optText(4000)
});

function AssignMachineryModal({ projectId, onClose }) {
  const machinery = useMachinery();
  const orders = useWorkOrders(projectId);
  const form = useForm({ machineryId: "", workOrderId: "", assignedAt: nowDateTimeInput(), initialHourMeter: "", notes: "" });
  const mutation = useApiMutation((payload) => operationsApi.assignMachinery(projectId, payload), { invalidate: [qk.operations(projectId), qk.machinery], onSuccess: onClose });
  const submit = useFormSubmit(form, assignMachinerySchema, mutation, (d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => !(k === "assignedAt" && v === null))));
  const available = (machinery.data || []).filter((m) => m.status === "AVAILABLE");
  const unavailable = (machinery.data || []).filter((m) => m.status !== "AVAILABLE");
  return (
    <Modal open size="lg" title="Asignar maquinaria al proyecto" onClose={onClose} busy={mutation.isPending}
      description="Solo se ofrecen equipos disponibles: el backend rechaza maquinaria en mantenimiento, fuera de servicio o con otra asignación vigente."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="am-form" loading={mutation.isPending} disabled={!available.length}>Asignar</Button></>}>
      <form id="am-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        {!machinery.isLoading && !available.length && <Alert tone="warning">No hay maquinaria disponible en este momento.</Alert>}
        <div className="form-grid">
          <SelectField form={form} name="machineryId" label="Maquinaria disponible" required className="span-2"
            options={available.map((m) => ({ value: m.id, label: `${m.assetCode} · ${m.name}${m.equipmentType ? ` (${m.equipmentType})` : ""}` }))} />
          <SelectField form={form} name="workOrderId" label="Orden de trabajo (opcional)" placeholder="Todo el proyecto"
            options={(orders.data || []).filter((o) => !["COMPLETED", "CANCELLED"].includes(o.status)).map((o) => ({ value: o.id, label: `${o.workOrderNumber} · ${o.title}` }))} />
          <TextField form={form} name="assignedAt" label="Fecha y hora de asignación" type="datetime-local" />
          <NumberField form={form} name="initialHourMeter" label="Horómetro inicial" suffix="h" min={0} />
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
        {unavailable.length > 0 && (
          <details>
            <summary className="small muted" style={{ cursor: "pointer" }}>Equipos no disponibles ({unavailable.length})</summary>
            <ul className="small" style={{ marginTop: 8 }}>
              {unavailable.map((m) => <li key={m.id}>{m.assetCode} · {m.name} — {statusMeta(MACHINERY_STATUS, m.status).label}</li>)}
            </ul>
          </details>
        )}
      </form>
    </Modal>
  );
}

function ReleaseMachineryModal({ assignment, projectId, onClose }) {
  const form = useForm({ releasedAt: nowDateTimeInput(), finalHourMeter: "", notes: "" });
  const initial = assignment.initialHourMeter != null ? Number(assignment.initialHourMeter) : null;
  const schema = z.object({ releasedAt: f.optDateTime(), finalHourMeter: f.optNumber(0, 999999999), notes: f.optText(4000) })
    .refine((v) => v.finalHourMeter == null || initial == null || v.finalHourMeter >= initial, { path: ["finalHourMeter"], message: `Debe ser mayor o igual al horómetro inicial (${initial}).` });
  const mutation = useApiMutation((payload) => operationsApi.releaseMachinery(assignment.id, payload), { invalidate: [qk.operations(projectId), qk.machinery], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => !(k === "releasedAt" && v === null))));
  return (
    <Modal open title={`Liberar ${assignment.assetCode}`} description="La maquinaria regresará al estado Disponible." onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" type="submit" form="rm-form" loading={mutation.isPending}>Liberar</Button></>}>
      <form id="rm-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="releasedAt" label="Fecha y hora de liberación" type="datetime-local" />
          <NumberField form={form} name="finalHourMeter" label="Horómetro final" suffix="h" min={initial ?? 0} hint={initial != null ? `Inicial: ${formatNumber(initial)} h` : undefined} />
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

export function MachineryAssignmentsPanel({ projectId }) {
  const { can } = useAuth();
  const assignments = useAssignments(projectId);
  const [modal, setModal] = useState(null);
  const rows = assignments.data?.machineryAssignments || [];
  return (
    <Card title="Maquinaria asignada" subtitle="Una maquinaria solo puede tener una asignación vigente a la vez" flush
      actions={can("machinery.assign") ? <Button size="sm" icon={Plus} onClick={() => setModal({ type: "assign" })}>Asignar maquinaria</Button> : null}>
      <DataTable loading={assignments.isLoading} error={assignments.error} rows={rows}
        empty={<EmptyState title="Sin maquinaria asignada" description="Asigna la perforadora antes de registrar bitácoras o cargas de combustible." />}
        columns={[
          { key: "machine", header: "Maquinaria", render: (a) => <div><div className="cell-title">{a.machineryName}</div><div className="cell-sub mono">{a.assetCode}</div></div> },
          { key: "wo", header: "Orden", render: (a) => (a.workOrderId ? `OT #${a.workOrderId}` : "Todo el proyecto") },
          { key: "assignedAt", header: "Asignada", render: (a) => formatDateTime(a.assignedAt) },
          { key: "releasedAt", header: "Liberada", render: (a) => (a.releasedAt ? formatDateTime(a.releasedAt) : <Badge tone="water">Vigente</Badge>) },
          { key: "meter", header: "Horómetro", align: "num", render: (a) => `${formatNumber(a.initialHourMeter)} → ${formatNumber(a.finalHourMeter)}` },
          { key: "notes", header: "Notas", render: (a) => a.notes || "—" },
          { key: "actions", header: "", className: "actions", render: (a) => (!a.releasedAt && can("machinery.assign") ? <Button size="sm" variant="secondary" icon={LogOut} onClick={() => setModal({ type: "release", assignment: a })}>Liberar</Button> : null) }
        ]} />
      {modal?.type === "assign" && <AssignMachineryModal projectId={projectId} onClose={() => setModal(null)} />}
      {modal?.type === "release" && <ReleaseMachineryModal projectId={projectId} assignment={modal.assignment} onClose={() => setModal(null)} />}
    </Card>
  );
}

/* ------------------------------ Personal ------------------------------ */
function AssignEmployeeModal({ projectId, existing, onClose }) {
  const employees = useEmployees();
  const orders = useWorkOrders(projectId);
  const form = useForm({ employeeId: "", workOrderId: "", assignedRole: "", startDate: todayKey(), endDate: "" });
  const schema = z.object({ employeeId: f.id("Selecciona al empleado."), workOrderId: f.optId(), assignedRole: f.optText(100), startDate: f.date("La fecha inicial"), endDate: f.optDate() })
    .superRefine((v, ctx) => {
      if (v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "La fecha final no puede ser anterior a la inicial." });
      const end = v.endDate || "9999-12-31";
      const overlap = existing.find((a) => a.employeeId === v.employeeId && toDateKey(a.startDate) <= end && (a.endDate ? toDateKey(a.endDate) : "9999-12-31") >= v.startDate);
      if (overlap) ctx.addIssue({ code: "custom", path: ["employeeId"], message: "El empleado ya tiene una asignación en este proyecto que se traslapa con ese periodo." });
    });
  const mutation = useApiMutation((payload) => operationsApi.assignEmployee(projectId, payload), { invalidate: [qk.operations(projectId)], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation);
  return (
    <Modal open size="lg" title="Asignar personal al proyecto" onClose={onClose} busy={mutation.isPending}
      description="El servidor también valida traslapes con asignaciones en otros proyectos."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="ae-form" loading={mutation.isPending}>Asignar</Button></>}>
      <form id="ae-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="employeeId" label="Empleado activo" required className="span-2"
            options={(employees.data || []).map((e) => ({ value: e.id, label: `${e.employeeNumber} · ${e.fullName} — ${e.jobTitle}` }))} />
          <TextField form={form} name="assignedRole" label="Rol en el proyecto" maxLength={100} hint="Ej. Perforador, Ayudante, Supervisor" />
          <SelectField form={form} name="workOrderId" label="Orden de trabajo (opcional)" placeholder="Todo el proyecto"
            options={(orders.data || []).filter((o) => !["COMPLETED", "CANCELLED"].includes(o.status)).map((o) => ({ value: o.id, label: o.workOrderNumber }))} />
          <TextField form={form} name="startDate" label="Fecha de inicio" type="date" required />
          <TextField form={form} name="endDate" label="Fecha de término" type="date" hint="Vacío = asignación abierta" />
        </div>
      </form>
    </Modal>
  );
}

function CloseAssignmentModal({ assignment, projectId, onClose }) {
  const start = toDateKey(assignment.startDate);
  const form = useForm({ endDate: todayKey() >= start ? todayKey() : start });
  const schema = z.object({ endDate: f.date("La fecha de cierre") }).refine((v) => v.endDate >= start, { path: ["endDate"], message: "No puede ser anterior al inicio." });
  const mutation = useApiMutation((payload) => operationsApi.closeEmployeeAssignment(assignment.id, payload.endDate), { invalidate: [qk.operations(projectId)], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation);
  return (
    <Modal open title={`Cerrar asignación · ${assignment.employeeName}`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" type="submit" form="ca-form" loading={mutation.isPending}>Cerrar asignación</Button></>}>
      <form id="ca-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <TextField form={form} name="endDate" label="Fecha de término" type="date" min={start} required />
      </form>
    </Modal>
  );
}

const attendanceSchema = z.object({
  employeeId: f.id("Selecciona al empleado."),
  workOrderId: f.optId(),
  attendanceDate: f.date("La fecha"),
  shiftCode: f.text(1, 20, "El turno"),
  status: z.enum(Object.keys(ATTENDANCE_STATUS)),
  actualStart: f.optTime(),
  actualEnd: f.optTime(),
  workedHours: f.number(0, 24),
  notes: f.optText(4000)
}).superRefine((v, ctx) => {
  if (Boolean(v.actualStart) !== Boolean(v.actualEnd)) ctx.addIssue({ code: "custom", path: ["actualEnd"], message: "Proporciona hora inicial y final juntas." });
});

function AttendanceModal({ projectId, assignments, onClose }) {
  const form = useForm({ employeeId: "", workOrderId: "", attendanceDate: todayKey(), shiftCode: "DAY", status: "PRESENT", actualStart: "", actualEnd: "", workedHours: "0", notes: "" });
  const eligible = assignments.filter((a) => isActiveEmployeeAssignment(a, form.values.attendanceDate));
  const mutation = useApiMutation((payload) => operationsApi.createAttendance(projectId, payload), { invalidate: [qk.operations(projectId)], onSuccess: onClose });
  const submit = useFormSubmit(form, attendanceSchema, mutation, (d) => {
    const out = { ...d };
    ["actualStart", "actualEnd"].forEach((k) => { if (out[k] === null) delete out[k]; });
    return out;
  });
  return (
    <Modal open size="lg" title="Registrar asistencia" onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="att-form" loading={mutation.isPending}>Registrar</Button></>}>
      <form id="att-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="attendanceDate" label="Fecha" type="date" required />
          <SelectField form={form} name="employeeId" label="Empleado con asignación vigente" required
            options={[...new Map(eligible.map((a) => [a.employeeId, a])).values()].map((a) => ({ value: a.employeeId, label: `${a.employeeName}${a.assignedRole ? ` · ${a.assignedRole}` : ""}` }))}
            hint={!eligible.length ? "Nadie tiene asignación vigente en esa fecha." : undefined} />
          <SelectField form={form} name="shiftCode" label="Turno" placeholder={null} options={SHIFTS} />
          <SelectField form={form} name="status" label="Incidencia" placeholder={null} options={optionsFrom(ATTENDANCE_STATUS)} />
          <TextField form={form} name="actualStart" label="Hora de entrada" type="time" />
          <TextField form={form} name="actualEnd" label="Hora de salida" type="time" />
          <NumberField form={form} name="workedHours" label="Horas trabajadas" suffix="h" min={0} max={24} />
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

export function PersonnelPanel({ projectId }) {
  const { can } = useAuth();
  const assignments = useAssignments(projectId);
  const attendance = useQuery({ queryKey: [...qk.operations(projectId), "attendance"], queryFn: () => operationsApi.attendance(projectId), select: (d) => d.attendance, enabled: can("attendance.manage") });
  const [modal, setModal] = useState(null);
  const rows = assignments.data?.employeeAssignments || [];
  return (
    <div className="stack-lg">
      <Card title="Personal asignado" flush
        actions={can("employees.assign") ? <Button size="sm" icon={Plus} onClick={() => setModal({ type: "assign" })}>Asignar personal</Button> : null}>
        <DataTable loading={assignments.isLoading} error={assignments.error} rows={rows}
          empty={<EmptyState title="Sin personal asignado" />}
          columns={[
            { key: "employee", header: "Empleado", render: (a) => <div><div className="cell-title">{a.employeeName}</div><div className="cell-sub mono">{a.employeeNumber}</div></div> },
            { key: "assignedRole", header: "Rol en el proyecto", render: (a) => a.assignedRole || "—" },
            { key: "wo", header: "Orden", render: (a) => (a.workOrderId ? `OT #${a.workOrderId}` : "Todo el proyecto") },
            { key: "period", header: "Periodo", render: (a) => `${formatDate(a.startDate)} – ${a.endDate ? formatDate(a.endDate) : "abierta"}` },
            { key: "status", header: "Estado", render: (a) => (isActiveEmployeeAssignment(a) ? <Badge tone="water">Vigente</Badge> : toDateKey(a.startDate) > todayKey() ? <Badge tone="info">Programada</Badge> : <Badge tone="neutral">Concluida</Badge>) },
            { key: "actions", header: "", className: "actions", render: (a) => (!a.endDate && can("employees.assign") ? <Button size="sm" variant="secondary" icon={UserMinus} onClick={() => setModal({ type: "close", assignment: a })}>Cerrar</Button> : null) }
          ]} />
      </Card>
      {can("attendance.manage") && (
        <Card title="Asistencia" subtitle="Registro operativo de incidencias (no liquida nómina)" flush
          actions={<Button size="sm" variant="secondary" icon={Plus} onClick={() => setModal({ type: "attendance" })}>Registrar asistencia</Button>}>
          <DataTable loading={attendance.isLoading} error={attendance.error} rows={attendance.data}
            empty={<EmptyState title="Sin registros de asistencia" />}
            columns={[
              { key: "attendanceDate", header: "Fecha", render: (a) => formatDate(a.attendanceDate) },
              { key: "employeeName", header: "Empleado", render: (a) => <div><div>{a.employeeName}</div><div className="cell-sub">{a.jobTitle}</div></div> },
              { key: "shiftCode", header: "Turno", render: (a) => SHIFT_LABEL[a.shiftCode] || a.shiftCode },
              { key: "status", header: "Incidencia", render: (a) => <StatusBadge map={ATTENDANCE_STATUS} value={a.status} /> },
              { key: "time", header: "Horario real", render: (a) => (a.actualStart ? `${formatTime(a.actualStart)} – ${formatTime(a.actualEnd)}` : "—") },
              { key: "workedHours", header: "Horas", align: "num", render: (a) => formatHours(a.workedHours) }
            ]} />
        </Card>
      )}
      {modal?.type === "assign" && <AssignEmployeeModal projectId={projectId} existing={rows} onClose={() => setModal(null)} />}
      {modal?.type === "close" && <CloseAssignmentModal projectId={projectId} assignment={modal.assignment} onClose={() => setModal(null)} />}
      {modal?.type === "attendance" && <AttendanceModal projectId={projectId} assignments={rows} onClose={() => setModal(null)} />}
    </div>
  );
}

export { isActiveEmployeeAssignment };
