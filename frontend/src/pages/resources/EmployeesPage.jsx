import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
import { Briefcase, Pencil, Plus } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import {
  Badge, Button, Card, CheckboxField, DataTable, EmptyState, FormError, Modal, NumberField, PageHeader, TextField,
  f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { formatDate, formatMoney, todayKey, toDateKey } from "../../lib/format.js";
import { qk, useEmployees } from "../../lib/queries.js";
import { useAllAssignments } from "./useAllAssignments.js";

function EmployeeModal({ employee, onClose }) {
  const editing = Boolean(employee);
  const form = useForm({
    employeeNumber: employee?.employeeNumber || "", fullName: employee?.fullName || "", jobTitle: employee?.jobTitle || "",
    phone: employee?.phone || "", hireDate: toDateKey(employee?.hireDate) || "", weeklySalary: employee?.weeklySalary ?? "", isActive: employee ? Boolean(employee.isActive) : true
  });
  const common = { fullName: f.text(2, 150, "El nombre"), jobTitle: f.text(2, 100, "El puesto"), phone: f.optText(40), hireDate: f.optDate(), weeklySalary: f.number(0, 9999999999.99) };
  const schema = editing ? z.object({ ...common, isActive: z.boolean() }) : z.object({ employeeNumber: f.text(1, 40, "El número de empleado"), ...common });
  const mutation = useApiMutation((payload) => (editing ? operationsApi.updateEmployee(employee.id, payload) : operationsApi.createEmployee(payload)), { invalidate: [qk.employees], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (data) => {
    if (!editing) return data;
    const norm = (k, v) => (v == null || v === "" ? null : k === "weeklySalary" ? Number(v) : k === "hireDate" ? toDateKey(v) : k === "isActive" ? Boolean(v) : v);
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => norm(k, employee[k]) !== norm(k, v)));
    if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
    return changed;
  });
  return (
    <Modal open size="lg" title={editing ? `Editar ${employee.fullName}` : "Registrar empleado"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="emp-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="emp-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          {!editing && <TextField form={form} name="employeeNumber" label="Número de empleado" required maxLength={40} />}
          <TextField form={form} name="fullName" label="Nombre completo" required maxLength={150} className={editing ? "span-2" : ""} />
          <TextField form={form} name="jobTitle" label="Puesto" required maxLength={100} hint="Ej. Perforador, Ayudante, Supervisor" />
          <TextField form={form} name="phone" label="Teléfono" maxLength={40} />
          <TextField form={form} name="hireDate" label="Fecha de ingreso" type="date" />
          <NumberField form={form} name="weeklySalary" label="Salario semanal (MXN)" required min={0} />
          {editing && <CheckboxField form={form} name="isActive" label="Empleado activo" hint="Un empleado inactivo no puede asignarse ni registrarse en bitácoras." />}
        </div>
      </form>
    </Modal>
  );
}

function AssignmentsModal({ employee, rows, onClose }) {
  const navigate = useNavigate();
  return (
    <Modal open size="lg" title={`Asignaciones · ${employee.fullName}`} onClose={onClose}>
      <DataTable rows={rows} onRowClick={(a) => navigate(`/proyectos/${a.projectId}?tab=personnel`)}
        empty={<EmptyState title="Sin asignaciones" />}
        columns={[
          { key: "project", header: "Proyecto", render: (a) => <div><div className="mono">{a.project.projectCode}</div><div className="cell-sub">{a.project.name}</div></div> },
          { key: "assignedRole", header: "Rol", render: (a) => a.assignedRole || "—" },
          { key: "period", header: "Periodo", render: (a) => `${formatDate(a.startDate)} – ${a.endDate ? formatDate(a.endDate) : "abierta"}` }
        ]} />
    </Modal>
  );
}

export default function EmployeesPage() {
  const { can } = useAuth();
  const [showInactive, setShowInactive] = useState(false);
  const [q, setQ] = useState("");
  const employees = useEmployees(showInactive);
  const all = useAllAssignments();
  const [modal, setModal] = useState(null);
  const today = todayKey();
  const currentFor = (id) => all.employees.filter((a) => a.employeeId === id && toDateKey(a.startDate) <= today && (!a.endDate || toDateKey(a.endDate) >= today));
  const rows = (employees.data || []).filter((e) => !q || `${e.employeeNumber} ${e.fullName} ${e.jobTitle}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="stack-lg">
      <PageHeader title="Empleados" description="Personal operativo, sus puestos y asignaciones por proyecto."
        actions={<Can permission="employees.manage"><Button icon={Plus} onClick={() => setModal({ type: "edit" })}>Registrar empleado</Button></Can>} />
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="e-q">Buscar</label><input id="e-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Número, nombre o puesto" /></div>
          <label className="checkbox" style={{ height: 36 }}><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Incluir inactivos</label>
        </div>
        <DataTable loading={employees.isLoading} error={employees.error} onRetry={employees.refetch} rows={rows}
          empty={<EmptyState title="Sin empleados" />}
          columns={[
            { key: "employeeNumber", header: "No.", render: (e) => <span className="mono">{e.employeeNumber}</span> },
            { key: "fullName", header: "Nombre", render: (e) => <div><div className="cell-title">{e.fullName}</div><div className="cell-sub">{e.jobTitle}</div></div> },
            { key: "phone", header: "Teléfono", render: (e) => e.phone || "—" },
            { key: "hireDate", header: "Ingreso", render: (e) => formatDate(e.hireDate) },
            { key: "weeklySalary", header: "Salario semanal", align: "num", render: (e) => formatMoney(e.weeklySalary) },
            { key: "isActive", header: "Estado", render: (e) => <Badge tone={e.isActive ? "success" : "neutral"}>{e.isActive ? "Activo" : "Inactivo"}</Badge> },
            { key: "current", header: "Asignación vigente", render: (e) => {
              if (all.loading) return <span className="muted small">…</span>;
              const current = currentFor(e.id);
              return current.length ? current.map((a) => <div key={a.id} className="small">{a.project.projectCode}{a.assignedRole ? ` · ${a.assignedRole}` : ""} <span className="muted">hasta {a.endDate ? formatDate(a.endDate) : "abierta"}</span></div>) : <span className="muted small">Disponible</span>;
            } },
            { key: "actions", header: "", className: "actions", render: (e) => (
              <>
                <Button size="sm" variant="ghost" icon={Briefcase} onClick={() => setModal({ type: "assignments", employee: e })} title="Asignaciones" aria-label="Asignaciones" />
                {can("employees.manage") && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal({ type: "edit", employee: e })} aria-label="Editar" />}
              </>
            ) }
          ]} />
      </Card>
      {modal?.type === "edit" && <EmployeeModal employee={modal.employee} onClose={() => setModal(null)} />}
      {modal?.type === "assignments" && <AssignmentsModal employee={modal.employee} rows={all.employees.filter((a) => a.employeeId === modal.employee.id)} onClose={() => setModal(null)} />}
    </div>
  );
}
