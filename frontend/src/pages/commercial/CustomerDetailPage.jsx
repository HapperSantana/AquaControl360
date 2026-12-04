import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FilePlus2, Pencil, Plus, Power, Star, Trash2, UserPlus } from "lucide-react";
import { z } from "zod";
import { customersApi, financeApi, projectsApi, quotationsApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import {
  Badge, Button, Card, CheckboxField, ConfirmDialog, DataTable, DetailList, EmptyState, FormError, KpiCard, LinkButton, Modal,
  PageHeader, QueryState, StatusBadge, Tabs, TestDataBadge, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { PROJECT_STATUS, QUOTATION_STATUS, RECEIVABLE_STATUS } from "../../lib/domain.js";
import { formatDate, formatMoney, isTestRecord } from "../../lib/format.js";
import { qk } from "../../lib/queries.js";
import { CustomerFormModal } from "./CustomerForm.jsx";

const contactSchema = z.object({
  fullName: f.text(2, 150, "El nombre"),
  position: f.optText(100),
  email: f.email(),
  phone: f.optText(40),
  isPrimary: z.boolean()
});

function ContactModal({ customerId, contact, onClose }) {
  const form = useForm({ fullName: contact?.fullName || "", position: contact?.position || "", email: contact?.email || "", phone: contact?.phone || "", isPrimary: Boolean(contact?.isPrimary) });
  const mutation = useApiMutation(
    (payload) => (contact ? customersApi.updateContact(customerId, contact.id, payload) : customersApi.addContact(customerId, payload)),
    { invalidate: [qk.customers], onSuccess: onClose }
  );
  const submit = useFormSubmit(form, contactSchema, mutation);
  return (
    <Modal open title={contact ? "Editar contacto" : "Nuevo contacto"} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="contact-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="contact-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="fullName" label="Nombre completo" required className="span-2" maxLength={150} />
          <TextField form={form} name="position" label="Puesto" maxLength={100} />
          <TextField form={form} name="phone" label="Teléfono" maxLength={40} />
          <TextField form={form} name="email" label="Correo electrónico" type="email" className="span-2" />
          <CheckboxField form={form} name="isPrimary" label="Contacto principal" hint="Solo puede existir un contacto principal por cliente." />
        </div>
      </form>
    </Modal>
  );
}

export default function CustomerDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [tab, setTab] = useState("general");
  const [editing, setEditing] = useState(false);
  const [contactModal, setContactModal] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const query = useQuery({ queryKey: [...qk.customers, "detail", id], queryFn: () => customersApi.get(id), select: (d) => d.customer });
  const projects = useQuery({ queryKey: [...qk.projects, "by-customer", id], queryFn: () => projectsApi.list({ customerId: id, pageSize: 100 }), enabled: tab === "projects" && can("projects.read") });
  const quotations = useQuery({ queryKey: [...qk.quotations, "by-customer", id], queryFn: () => quotationsApi.list({ customerId: id, pageSize: 100 }), enabled: tab === "quotations" && can("quotations.read") });
  const receivables = useQuery({ queryKey: ["finance", "receivables", "customer", id], queryFn: () => financeApi.receivables({ customerId: id }), enabled: tab === "finance" && can("finance.receivables.read") });

  const statusMutation = useApiMutation((isActive) => customersApi.setStatus(id, isActive), { invalidate: [qk.customers], onSuccess: () => setConfirm(null) });
  const deleteContact = useApiMutation((contactId) => customersApi.deleteContact(id, contactId), { invalidate: [qk.customers], onSuccess: () => setConfirm(null) });

  return (
    <QueryState query={query}>
      {(customer) => (
        <div className="stack-lg">
          <PageHeader
            breadcrumbs={[{ label: "Clientes", to: "/comercial/clientes" }, { label: customer.businessName }]}
            title={customer.businessName}
            badges={<><Badge tone={customer.isActive ? "success" : "neutral"}>{customer.isActive ? "Activo" : "Inactivo"}</Badge><TestDataBadge show={isTestRecord(customer.businessName)} /></>}
            description={`${customer.customerType === "COMPANY" ? "Persona moral" : "Persona física"}${customer.taxId ? ` · RFC ${customer.taxId}` : ""} · Cliente desde ${formatDate(customer.createdAt)}`}
            actions={(
              <>
                <Can permission="quotations.create">
                  {customer.isActive && <LinkButton variant="primary" icon={FilePlus2} to={`/comercial/cotizaciones/nueva?customer=${customer.id}`}>Nueva cotización</LinkButton>}
                </Can>
                <Can permission="customers.update">
                  <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>Editar</Button>
                  <Button variant={customer.isActive ? "secondary" : "success"} icon={Power} onClick={() => setConfirm({ type: "status" })}>{customer.isActive ? "Desactivar" : "Activar"}</Button>
                </Can>
              </>
            )}
          />

          <div className="kpi-grid">
            <KpiCard label="Proyectos" value={customer.summary?.projectsCount ?? 0} tone="water" onClick={() => setTab("projects")} />
            <KpiCard label="Cotizaciones" value={customer.summary?.quotationsCount ?? 0} tone="info" onClick={() => setTab("quotations")} />
            <KpiCard label="Prospectos vinculados" value={customer.summary?.linkedProspectsCount ?? 0} tone="navy" />
            <KpiCard label="Contactos" value={customer.contacts.length} tone="success" />
          </div>

          <Tabs active={tab} onChange={setTab} tabs={[
            { id: "general", label: "Información y contactos" },
            can("projects.read") && { id: "projects", label: "Historial de proyectos" },
            can("quotations.read") && { id: "quotations", label: "Historial de cotizaciones" },
            can("finance.receivables.read") && { id: "finance", label: "Cuentas por cobrar" }
          ].filter(Boolean)} />

          {tab === "general" && (
            <div className="grid grid-2">
              <Card title="Datos generales">
                <DetailList items={[
                  { label: "Correo", value: customer.email },
                  { label: "Teléfono", value: customer.phone },
                  { label: "Domicilio", value: [customer.streetAddress, customer.neighborhood].filter(Boolean).join(", ") || null },
                  { label: "Municipio / Estado", value: [customer.municipality, customer.state].filter(Boolean).join(", ") || null },
                  { label: "C.P.", value: customer.postalCode },
                  { label: "Última actualización", value: formatDate(customer.updatedAt) }
                ]} />
                {customer.notes && <p style={{ marginTop: 16, whiteSpace: "pre-wrap" }} className="muted">{customer.notes}</p>}
              </Card>
              <Card title="Contactos" flush actions={can("customers.update") && customer.isActive ? <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setContactModal({})}>Agregar</Button> : null}>
                <DataTable
                  rows={customer.contacts}
                  empty={<EmptyState title="Sin contactos" description="Agrega al menos un contacto para el seguimiento comercial." />}
                  columns={[
                    { key: "fullName", header: "Nombre", render: (c) => <div><div className="cell-title row" style={{ gap: 6 }}>{c.fullName}{c.isPrimary ? <Star size={13} fill="#eda100" color="#eda100" aria-label="Principal" /> : null}</div><div className="cell-sub">{c.position || ""}</div></div> },
                    { key: "email", header: "Contacto", render: (c) => <div><div>{c.email || "—"}</div><div className="cell-sub">{c.phone || ""}</div></div> },
                    can("customers.update") && customer.isActive && { key: "actions", header: "", className: "actions", render: (c) => (
                      <>
                        <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setContactModal({ contact: c })} aria-label="Editar contacto" />
                        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirm({ type: "contact", contact: c })} aria-label="Eliminar contacto" />
                      </>
                    ) }
                  ].filter(Boolean)}
                />
              </Card>
            </div>
          )}

          {tab === "projects" && (
            <Card title="Proyectos del cliente" flush>
              <DataTable loading={projects.isLoading} error={projects.error} rows={projects.data?.projects} onRowClick={(p) => navigate(`/proyectos/${p.id}`)}
                empty={<EmptyState title="Sin proyectos" description="Los proyectos se crean desde una cotización aceptada o de forma directa." />}
                columns={[
                  { key: "projectCode", header: "Código", render: (p) => <span className="mono">{p.projectCode}</span> },
                  { key: "name", header: "Proyecto", render: (p) => <span className="cell-title">{p.name}</span> },
                  { key: "status", header: "Estado", render: (p) => <StatusBadge map={PROJECT_STATUS} value={p.status} /> },
                  { key: "start", header: "Inicio planeado", render: (p) => formatDate(p.plannedStartDate) },
                  { key: "amount", header: "Importe", align: "num", render: (p) => formatMoney(p.contractedAmount) }
                ]} />
            </Card>
          )}

          {tab === "quotations" && (
            <Card title="Cotizaciones del cliente" flush actions={can("quotations.create") && customer.isActive ? <LinkButton size="sm" icon={Plus} to={`/comercial/cotizaciones/nueva?customer=${customer.id}`}>Nueva</LinkButton> : null}>
              <DataTable loading={quotations.isLoading} error={quotations.error} rows={quotations.data?.quotations} onRowClick={(q) => navigate(`/comercial/cotizaciones/${q.id}`)}
                empty={<EmptyState title="Sin cotizaciones" />}
                columns={[
                  { key: "quotationNumber", header: "Folio", render: (q) => <span className="mono">{q.quotationNumber}</span> },
                  { key: "issueDate", header: "Emisión", render: (q) => formatDate(q.issueDate) },
                  { key: "validUntil", header: "Vigencia", render: (q) => formatDate(q.validUntil) },
                  { key: "status", header: "Estado", render: (q) => <StatusBadge map={QUOTATION_STATUS} value={q.status} /> },
                  { key: "total", header: "Total", align: "num", render: (q) => formatMoney(q.totalAmount) }
                ]} />
            </Card>
          )}

          {tab === "finance" && (
            <Card title="Cuentas por cobrar del cliente" flush>
              <DataTable loading={receivables.isLoading} error={receivables.error} rows={receivables.data?.receivables}
                empty={<EmptyState title="Sin cuentas por cobrar" />}
                columns={[
                  { key: "projectCode", header: "Proyecto", render: (r) => <span className="mono">{r.projectCode}</span> },
                  { key: "description", header: "Concepto" },
                  { key: "dueDate", header: "Vencimiento", render: (r) => formatDate(r.dueDate) },
                  { key: "status", header: "Estado", render: (r) => <StatusBadge map={RECEIVABLE_STATUS} value={r.status} /> },
                  { key: "amount", header: "Importe", align: "num", render: (r) => formatMoney(r.amount) },
                  { key: "outstanding", header: "Saldo", align: "num", render: (r) => formatMoney(r.outstanding) }
                ]} />
            </Card>
          )}

          {editing && <CustomerFormModal open customer={customer} onClose={() => setEditing(false)} />}
          {contactModal && <ContactModal customerId={customer.id} contact={contactModal.contact} onClose={() => setContactModal(null)} />}
          <ConfirmDialog
            open={confirm?.type === "status"}
            title={customer.isActive ? "Desactivar cliente" : "Activar cliente"}
            message={customer.isActive ? "Un cliente inactivo no puede recibir nuevas cotizaciones, proyectos ni cobros. ¿Deseas continuar?" : "El cliente volverá a estar disponible para operaciones comerciales."}
            tone={customer.isActive ? "danger" : "success"}
            confirmLabel={customer.isActive ? "Desactivar" : "Activar"}
            busy={statusMutation.isPending}
            onClose={() => setConfirm(null)}
            onConfirm={() => statusMutation.mutate(!customer.isActive)}
          />
          <ConfirmDialog
            open={confirm?.type === "contact"}
            title="Eliminar contacto"
            message={`Se eliminará el contacto «${confirm?.contact?.fullName}». Esta acción no se puede deshacer.`}
            tone="danger" confirmLabel="Eliminar"
            busy={deleteContact.isPending}
            onClose={() => setConfirm(null)}
            onConfirm={() => deleteContact.mutate(confirm.contact.id)}
          />
        </div>
      )}
    </QueryState>
  );
}
