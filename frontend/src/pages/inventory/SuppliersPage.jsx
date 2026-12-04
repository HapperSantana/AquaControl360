import { useState } from "react";
import { z } from "zod";
import { Pencil, Plus } from "lucide-react";
import { inventoryApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import { Badge, Button, Card, DataTable, EmptyState, FormError, Modal, PageHeader, TextField, f, useApiMutation, useForm, useFormSubmit } from "../../components/ui/index.js";
import { qk, useSuppliers } from "../../lib/queries.js";

const KEYS = ["businessName", "taxId", "contactName", "email", "phone", "address"];
const schema = z.object({ businessName: f.text(2, 180, "La razón social"), taxId: f.optText(20), contactName: f.optText(150), email: f.email(), phone: f.optText(40), address: f.optText(255) });

function SupplierModal({ supplier, onClose }) {
  const form = useForm(Object.fromEntries(KEYS.map((k) => [k, supplier?.[k] ?? ""])));
  const mutation = useApiMutation((payload) => (supplier ? inventoryApi.updateSupplier(supplier.id, payload) : inventoryApi.createSupplier(payload)), { invalidate: [qk.inventory], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (data) => {
    if (!supplier) return data;
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => (supplier[k] ?? null) !== v));
    if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
    return changed;
  });
  return (
    <Modal open size="lg" title={supplier ? `Editar ${supplier.businessName}` : "Nuevo proveedor"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="sup-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="sup-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="businessName" label="Razón social" required className="span-2" maxLength={180} />
          <TextField form={form} name="taxId" label="RFC" maxLength={20} />
          <TextField form={form} name="contactName" label="Contacto" maxLength={150} />
          <TextField form={form} name="email" label="Correo" type="email" />
          <TextField form={form} name="phone" label="Teléfono" maxLength={40} />
          <TextField form={form} name="address" label="Dirección" className="span-2" maxLength={255} />
        </div>
      </form>
    </Modal>
  );
}

export default function SuppliersPage() {
  const { can } = useAuth();
  const suppliers = useSuppliers();
  const [modal, setModal] = useState(null);
  return (
    <div className="stack-lg">
      <PageHeader title="Proveedores" description="Proveedores de combustible, fluidos, materiales y servicios."
        actions={<Can permission="suppliers.manage"><Button icon={Plus} onClick={() => setModal({})}>Nuevo proveedor</Button></Can>} />
      <Card flush>
        <DataTable loading={suppliers.isLoading} error={suppliers.error} onRetry={suppliers.refetch} rows={suppliers.data}
          empty={<EmptyState title="Sin proveedores" />}
          columns={[
            { key: "businessName", header: "Proveedor", render: (s) => <div><div className="cell-title">{s.businessName}</div><div className="cell-sub">{s.taxId || ""}</div></div> },
            { key: "contactName", header: "Contacto", render: (s) => s.contactName || "—" },
            { key: "contact", header: "Correo / teléfono", render: (s) => <div><div>{s.email || "—"}</div><div className="cell-sub">{s.phone || ""}</div></div> },
            { key: "address", header: "Dirección", render: (s) => s.address || "—" },
            { key: "isActive", header: "Estado", render: (s) => <Badge tone={s.isActive ? "success" : "neutral"}>{s.isActive ? "Activo" : "Inactivo"}</Badge> },
            { key: "actions", header: "", className: "actions", render: (s) => (can("suppliers.manage") && s.isActive ? <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal({ supplier: s })} aria-label="Editar" /> : null) }
          ]} />
      </Card>
      {modal && <SupplierModal supplier={modal.supplier} onClose={() => setModal(null)} />}
    </div>
  );
}
