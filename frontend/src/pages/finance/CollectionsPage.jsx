import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link2, Plus } from "lucide-react";
import { financeApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import { Button, Card, DataTable, EmptyState, KpiCard, PageHeader, TestDataBadge } from "../../components/ui/index.js";
import { PAYMENT_METHOD_LABEL } from "../../lib/domain.js";
import { formatDate, formatMoney, isTestRecord } from "../../lib/format.js";
import { qk, useCustomerOptions, useProjectOptions } from "../../lib/queries.js";
import { AllocatePaymentModal, CustomerPaymentModal } from "../../components/domain/FinanceForms.jsx";

export default function CollectionsPage() {
  const { can } = useAuth();
  const [filters, setFilters] = useState({ customerId: "", projectId: "" });
  const [modal, setModal] = useState(null);
  const customers = useCustomerOptions();
  const projects = useProjectOptions();
  const query = useQuery({
    queryKey: [...qk.finance, "payments", filters],
    queryFn: () => financeApi.customerPayments({ customerId: filters.customerId || undefined, projectId: filters.projectId || undefined }),
    select: (d) => d.payments
  });
  const projectCode = (id) => (projects.data || []).find((p) => p.id === id)?.projectCode || (id ? `#${id}` : "—");
  const total = (key) => (query.data || []).reduce((s, p) => s + Number(p[key]), 0);
  return (
    <div className="stack-lg">
      <PageHeader title="Cobros" description="Entradas de efectivo de clientes y su aplicación a cuentas por cobrar (últimos 500)."
        actions={<Can permission="finance.collections.manage"><Button icon={Plus} onClick={() => setModal({ type: "new" })}>Registrar cobro</Button></Can>} />
      <div className="kpi-grid">
        <KpiCard label="Importe recibido" value={formatMoney(total("amount"))} tone="success" loading={query.isLoading} />
        <KpiCard label="Aplicado a cuentas" value={formatMoney(total("allocatedAmount"))} tone="info" loading={query.isLoading} />
        <KpiCard label="Sin aplicar (anticipos)" value={formatMoney(total("unappliedAmount"))} tone="warning" loading={query.isLoading} />
      </div>
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="c-c">Cliente</label><select id="c-c" className="select" value={filters.customerId} onChange={(e) => setFilters({ ...filters, customerId: e.target.value })}><option value="">Todos</option>{(customers.data || []).map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}</select></div>
          <div className="field grow"><label htmlFor="c-p">Proyecto</label><select id="c-p" className="select" value={filters.projectId} onChange={(e) => setFilters({ ...filters, projectId: e.target.value })}><option value="">Todos</option>{(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.projectCode} · {p.name}</option>)}</select></div>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={query.data}
          empty={<EmptyState title="Sin cobros registrados" />}
          columns={[
            { key: "paymentDate", header: "Fecha", render: (p) => formatDate(p.paymentDate) },
            { key: "customerName", header: "Cliente", render: (p) => <div className="row"><span className="cell-title">{p.customerName}</span><TestDataBadge show={isTestRecord(p.customerName)} /></div> },
            { key: "projectId", header: "Proyecto", render: (p) => <span className="mono">{projectCode(p.projectId)}</span> },
            { key: "paymentMethod", header: "Método", render: (p) => PAYMENT_METHOD_LABEL[p.paymentMethod] || p.paymentMethod },
            { key: "bankReference", header: "Referencia", render: (p) => <div><div>{p.bankReference || "—"}</div><div className="cell-sub">{p.bankAccountLabel || ""}</div></div> },
            { key: "amount", header: "Importe", align: "num", render: (p) => <strong>{formatMoney(p.amount)}</strong> },
            { key: "allocatedAmount", header: "Aplicado", align: "num", render: (p) => formatMoney(p.allocatedAmount) },
            { key: "unappliedAmount", header: "Sin aplicar", align: "num", render: (p) => formatMoney(p.unappliedAmount) },
            { key: "actions", header: "", className: "actions", render: (p) => (can("finance.collections.manage") && Number(p.unappliedAmount) > 0
              ? <Button size="sm" variant="secondary" icon={Link2} onClick={() => setModal({ type: "allocate", payment: p })}>Aplicar</Button> : null) }
          ]} />
      </Card>
      {modal?.type === "new" && <CustomerPaymentModal onClose={() => setModal(null)} />}
      {modal?.type === "allocate" && <AllocatePaymentModal payment={modal.payment} onClose={() => setModal(null)} />}
    </div>
  );
}
