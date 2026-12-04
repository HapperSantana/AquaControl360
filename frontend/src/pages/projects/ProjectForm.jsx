import { z } from "zod";
import { projectsApi } from "../../api/services.js";
import { Button, FormError, Modal, NumberField, SelectField, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit } from "../../components/ui/index.js";
import { toDateKey } from "../../lib/format.js";
import { qk, useCustomerOptions, useManagerOptions } from "../../lib/queries.js";

const base = {
  name: f.text(2, 180, "El nombre"),
  description: f.optText(12000),
  siteAddress: f.optText(255),
  municipality: f.optText(120),
  state: f.optText(120),
  latitude: f.optNumber(-90, 90),
  longitude: f.optNumber(-180, 180),
  plannedStartDate: f.optDate(),
  plannedEndDate: f.optDate(),
  targetDepthM: f.optNumber(0, 100000),
  contractedAmount: f.optNumber(0, 999999999999.99),
  projectManagerId: f.optId()
};
const refine = (v, ctx) => {
  if ((v.latitude == null) !== (v.longitude == null)) ctx.addIssue({ code: "custom", path: ["longitude"], message: "Proporciona latitud y longitud juntas." });
  if (v.plannedStartDate && v.plannedEndDate && v.plannedEndDate < v.plannedStartDate) ctx.addIssue({ code: "custom", path: ["plannedEndDate"], message: "El término no puede ser anterior al inicio." });
  if (v.actualStartDate && v.actualEndDate && v.actualEndDate < v.actualStartDate) ctx.addIssue({ code: "custom", path: ["actualEndDate"], message: "El término real no puede ser anterior al inicio real." });
};
const createSchema = z.object({ customerId: f.id("Selecciona el cliente."), ...base }).superRefine(refine);
const updateSchema = z.object({ ...base, actualStartDate: f.optDate(), actualEndDate: f.optDate() }).superRefine(refine);

const DATE_KEYS = ["plannedStartDate", "plannedEndDate", "actualStartDate", "actualEndDate"];
const NUM_KEYS = ["latitude", "longitude", "targetDepthM", "contractedAmount", "projectManagerId"];

/** Alta directa (POST /projects) o edición (PATCH /projects/:id). */
export function ProjectFormModal({ project, onClose, onSaved }) {
  const editing = Boolean(project);
  const customers = useCustomerOptions();
  const managers = useManagerOptions();
  const initial = Object.fromEntries([...Object.keys(base), "customerId", "actualStartDate", "actualEndDate"].map((key) => {
    const value = project?.[key];
    if (DATE_KEYS.includes(key)) return [key, toDateKey(value) || ""];
    return [key, value ?? ""];
  }));
  const form = useForm(initial);
  const mutation = useApiMutation((payload) => (editing ? projectsApi.update(project.id, payload) : projectsApi.create(payload)), {
    invalidate: [qk.projects, ["search"]],
    onSuccess: (data) => { onSaved?.(data); onClose(); }
  });
  const submit = useFormSubmit(form, editing ? updateSchema : createSchema, mutation, (data) => {
    if (!editing) return data;
    const normalize = (key, value) => {
      if (value == null || value === "") return null;
      if (DATE_KEYS.includes(key)) return toDateKey(value);
      if (NUM_KEYS.includes(key)) return Number(value);
      return value;
    };
    const changed = Object.fromEntries(Object.entries(data).filter(([key, value]) => normalize(key, project[key]) !== normalize(key, value)));
    if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
    return changed;
  });

  return (
    <Modal open size="lg" title={editing ? `Editar ${project.projectCode}` : "Nuevo proyecto directo"} onClose={onClose} busy={mutation.isPending}
      description={editing ? undefined : "Para proyectos contratados sin cotización. Si existe una cotización aceptada, conviértela desde la cotización para conservar sus conceptos."}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="project-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="project-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          {!editing && (
            <SelectField form={form} name="customerId" label="Cliente" required className="span-2"
              options={(customers.data || []).map((c) => ({ value: c.id, label: c.businessName }))} />
          )}
          <TextField form={form} name="name" label="Nombre del proyecto" required className="span-2" maxLength={180} />
          <TextField form={form} name="siteAddress" label="Dirección del sitio" className="span-2" maxLength={255} />
          <TextField form={form} name="municipality" label="Municipio" maxLength={120} />
          <TextField form={form} name="state" label="Estado" maxLength={120} />
          <NumberField form={form} name="latitude" label="Latitud" hint="Grados decimales (−90 a 90)" />
          <NumberField form={form} name="longitude" label="Longitud" hint="Grados decimales (−180 a 180)" />
          <TextField form={form} name="plannedStartDate" label="Inicio planeado" type="date" />
          <TextField form={form} name="plannedEndDate" label="Término planeado" type="date" />
          {editing && <TextField form={form} name="actualStartDate" label="Inicio real" type="date" />}
          {editing && <TextField form={form} name="actualEndDate" label="Término real" type="date" />}
          <NumberField form={form} name="targetDepthM" label="Profundidad objetivo" suffix="m" min={0} />
          <NumberField form={form} name="contractedAmount" label="Importe contratado (MXN)" min={0} />
          {managers.data && (
            <SelectField form={form} name="projectManagerId" label="Responsable del proyecto" placeholder="Sin asignar"
              options={managers.data.map((u) => ({ value: u.id, label: `${u.full_name} · ${u.role_name}` }))} />
          )}
          <TextAreaField form={form} name="description" label="Descripción" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}
