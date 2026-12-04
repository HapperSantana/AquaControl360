import { z } from "zod";
import { customersApi } from "../../api/services.js";
import { Button, FormError, Modal, SelectField, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit } from "../../components/ui/index.js";
import { qk } from "../../lib/queries.js";

const schema = z.object({
  customerType: z.enum(["INDIVIDUAL", "COMPANY"], { errorMap: () => ({ message: "Selecciona el tipo de cliente." }) }),
  businessName: f.text(2, 180, "La razón social o nombre"),
  taxId: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null), z.string().max(20, "Máximo 20 caracteres.").nullable()),
  email: f.email(),
  phone: f.optText(40),
  streetAddress: f.optText(220),
  neighborhood: f.optText(120),
  municipality: f.optText(120),
  state: f.optText(120),
  postalCode: f.optText(12),
  notes: f.optText(6000),
  contactName: f.optText(150),
  contactPosition: f.optText(100),
  contactEmail: f.email(),
  contactPhone: f.optText(40)
}).superRefine((value, ctx) => {
  if (value.contactName !== null && value.contactName.length < 2) ctx.addIssue({ code: "custom", path: ["contactName"], message: "Debe tener al menos 2 caracteres." });
  if (!value.contactName && (value.contactEmail || value.contactPhone || value.contactPosition)) ctx.addIssue({ code: "custom", path: ["contactName"], message: "Indica el nombre del contacto." });
});

const FIELDS = ["customerType", "businessName", "taxId", "email", "phone", "streetAddress", "neighborhood", "municipality", "state", "postalCode", "notes"];

/** Alta y edición de clientes (POST /customers, PATCH /customers/:id). */
export function CustomerFormModal({ open, onClose, customer, onSaved }) {
  const editing = Boolean(customer);
  const initial = Object.fromEntries(FIELDS.map((key) => [key, customer?.[key] ?? (key === "customerType" ? "COMPANY" : "")]));
  const form = useForm({ ...initial, contactName: "", contactPosition: "", contactEmail: "", contactPhone: "" });

  const mutation = useApiMutation(
    (payload) => (editing ? customersApi.update(customer.id, payload) : customersApi.create(payload)),
    { invalidate: [qk.customers, ["search"]], onSuccess: (data) => { onSaved?.(data); onClose(); } }
  );

  const submit = useFormSubmit(form, schema, mutation, (data) => {
    const base = Object.fromEntries(FIELDS.map((key) => [key, data[key]]));
    if (editing) {
      const changed = Object.fromEntries(Object.entries(base).filter(([key, value]) => (customer[key] ?? null) !== value));
      if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
      return changed;
    }
    const contacts = data.contactName ? [{ fullName: data.contactName, position: data.contactPosition, email: data.contactEmail, phone: data.contactPhone, isPrimary: true }] : [];
    return { ...base, contacts };
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={mutation.isPending}
      size="lg"
      title={editing ? `Editar cliente · ${customer.businessName}` : "Nuevo cliente"}
      description="Los datos fiscales se validan en el servidor; el RFC no puede repetirse."
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>Cancelar</Button>
          <Button type="submit" form="customer-form" loading={mutation.isPending}>{editing ? "Guardar cambios" : "Registrar cliente"}</Button>
        </>
      )}
    >
      <form id="customer-form" onSubmit={submit} noValidate className="stack">
        <FormError form={form} />
        <div className="form-grid">
          <SelectField form={form} name="customerType" label="Tipo de cliente" required placeholder={null}
            options={[{ value: "COMPANY", label: "Persona moral (empresa)" }, { value: "INDIVIDUAL", label: "Persona física" }]} />
          <TextField form={form} name="taxId" label="RFC / identificador fiscal" maxLength={20} hint="Opcional. Se guarda en mayúsculas." />
          <TextField form={form} name="businessName" label="Razón social o nombre" required className="span-2" maxLength={180} />
          <TextField form={form} name="email" label="Correo electrónico" type="email" />
          <TextField form={form} name="phone" label="Teléfono" maxLength={40} />
          <div className="form-section-title">Domicilio</div>
          <TextField form={form} name="streetAddress" label="Calle y número" className="span-2" maxLength={220} />
          <TextField form={form} name="neighborhood" label="Colonia" maxLength={120} />
          <TextField form={form} name="postalCode" label="Código postal" maxLength={12} />
          <TextField form={form} name="municipality" label="Municipio" maxLength={120} />
          <TextField form={form} name="state" label="Estado" maxLength={120} />
          {!editing && (
            <>
              <div className="form-section-title">Contacto principal (opcional)</div>
              <TextField form={form} name="contactName" label="Nombre del contacto" maxLength={150} />
              <TextField form={form} name="contactPosition" label="Puesto" maxLength={100} />
              <TextField form={form} name="contactEmail" label="Correo del contacto" type="email" />
              <TextField form={form} name="contactPhone" label="Teléfono del contacto" maxLength={40} />
            </>
          )}
          <TextAreaField form={form} name="notes" label="Notas" className="span-all" maxLength={6000} />
        </div>
      </form>
    </Modal>
  );
}
