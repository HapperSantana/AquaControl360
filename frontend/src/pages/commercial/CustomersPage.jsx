import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { customersApi } from "../../api/services.js";
import { Can } from "../../auth/AuthContext.jsx";
import { Badge, Button, Card, DataTable, EmptyState, PageHeader, Pagination, TestDataBadge } from "../../components/ui/index.js";
import { qk } from "../../lib/queries.js";
import { formatDate, isTestRecord } from "../../lib/format.js";
import { CustomerFormModal } from "./CustomerForm.jsx";
import { useDebounced } from "../../lib/hooks.js";

export default function CustomersPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [customerType, setCustomerType] = useState("");
  const [isActive, setIsActive] = useState("true");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const search = useDebounced(q);

  useEffect(() => setPage(1), [search, customerType, isActive]);

  const query = useQuery({
    queryKey: [...qk.customers, "list", { search, customerType, isActive, page }],
    queryFn: () => customersApi.list({ q: search || undefined, customerType: customerType || undefined, isActive, page, pageSize: 20 }),
    placeholderData: keepPreviousData
  });

  return (
    <div className="stack-lg">
      <PageHeader
        title="Clientes"
        description="Expedientes de clientes con sus contactos, proyectos y cotizaciones."
        actions={<Can permission="customers.create"><Button icon={Plus} onClick={() => setCreating(true)}>Nuevo cliente</Button></Can>}
      />
      <Card flush>
        <div className="toolbar">
          <div className="field grow">
            <label htmlFor="customer-search">Buscar</label>
            <div className="input-suffix">
              <input id="customer-search" className="input" placeholder="Nombre, RFC, correo, teléfono o contacto" value={q} onChange={(e) => setQ(e.target.value)} maxLength={120} />
              <Search size={15} className="suffix" />
            </div>
          </div>
          <div className="field">
            <label htmlFor="customer-type">Tipo</label>
            <select id="customer-type" className="select" value={customerType} onChange={(e) => setCustomerType(e.target.value)}>
              <option value="">Todos</option>
              <option value="COMPANY">Persona moral</option>
              <option value="INDIVIDUAL">Persona física</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="customer-active">Estado</label>
            <select id="customer-active" className="select" value={isActive} onChange={(e) => setIsActive(e.target.value)}>
              <option value="true">Activos</option>
              <option value="false">Inactivos</option>
              <option value="all">Todos</option>
            </select>
          </div>
        </div>
        <DataTable
          loading={query.isLoading}
          error={query.error}
          onRetry={query.refetch}
          rows={query.data?.customers}
          onRowClick={(c) => navigate(`/comercial/clientes/${c.id}`)}
          empty={<EmptyState title="No se encontraron clientes" description={search ? "Prueba con otro término de búsqueda." : "Registra el primer cliente para iniciar el flujo comercial."} />}
          columns={[
            { key: "businessName", header: "Cliente", render: (c) => (
              <div>
                <div className="cell-title">{c.businessName}</div>
                <div className="cell-sub">{c.customerType === "COMPANY" ? "Persona moral" : "Persona física"}{c.taxId ? ` · ${c.taxId}` : ""}</div>
              </div>
            ) },
            { key: "contact", header: "Contacto", render: (c) => <div><div>{c.email || "—"}</div><div className="cell-sub">{c.phone || ""}</div></div> },
            { key: "location", header: "Ubicación", render: (c) => [c.municipality, c.state].filter(Boolean).join(", ") || "—" },
            { key: "projectsCount", header: "Proyectos", align: "num" },
            { key: "contactsCount", header: "Contactos", align: "num" },
            { key: "status", header: "Estado", render: (c) => (
              <div className="row">
                <Badge tone={c.isActive ? "success" : "neutral"}>{c.isActive ? "Activo" : "Inactivo"}</Badge>
                <TestDataBadge show={isTestRecord(c.businessName)} />
              </div>
            ) },
            { key: "createdAt", header: "Alta", render: (c) => formatDate(c.createdAt) }
          ]}
        />
        <Pagination pagination={query.data?.pagination} onPage={setPage} />
      </Card>
      {creating && <CustomerFormModal open onClose={() => setCreating(false)} onSaved={(data) => navigate(`/comercial/clientes/${data.customerId}`)} />}
    </div>
  );
}
