import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { HandCoins, Plus } from "lucide-react";
import { financeApi } from "../../api/services.js";
import { Can } from "../../auth/AuthContext.jsx";
import { Button, Card, DataTable, EmptyState, KpiCard, PageHeader, StatusBadge, TestDataBadge } from "../../components/ui/index.js";
import { PRIORITY, RECEIVABLE_STATUS, optionsFrom } from "../../lib/domain.js";
import { formatDate, formatMoney, isTestRecord } from "../../lib/format.js";
import { qk, useCustomerOptions, useProjectOptions } from "../../lib/queries.js";
import { CustomerPaymentModal, ReceivableFormModal } from "../../components/domain/FinanceForms.jsx";

export default function ReceivablesPage() {
  const navigate = useNavigate();
  const [filters, setFilters] = useState({ status: "ALL", customerId: "", projectId: "", priority: "" });
  const [modal, setModal] = useState(null);
  const customers = useCustomerOptions();
  const projects = useProjectOptions();
  const query = useQuery({
    queryKey: [...qk.finance, "receivables", filters.status, filters.customerId, filters.projectId],
    queryFn: () => financeApi.receivables({ status: filters.status, customerId: filters.customerId || undefined, projectId: filters.projectId || undefined }),
    select: (d) => d.receivables
  });
  const rows = (query.data || []).filter((r) => !filters.priority || (r.collectionPriority === filters.priority && !["PAID", "CANCELLED"].includes(r.status)));
  const open = (query.data || []).filter((r) => !["PAID", "CANCELLED"].includes(r.status));
  const sum = (list, key) => list.reduce((s, r) => s + Number(r[key]), 0);
  const set = (key) => (e) => setFilters({ ...filters, [key]: e.target.value });

  return (
    <div className="stack-lg">
      <PageHeader title="Cuentas por cobrar" description="Saldos pendientes de clientes con prioridad de cobranza según vencimiento."
        actions={(
          <>
            <Can permission="finance.collections.manage"><Button variant="secondary" icon={HandCoins} onClick={() => setModal("payment")}>Registrar cobro</Button></Can>
            <Can permission="finance.receivables.manage"><Button icon={Plus} onClick={() => setModal("receivable")}>Nueva cuenta por cobrar</Button></Can>
          </>
        )} />
      <div className="kpi-grid">
        <KpiCard label="Saldo pendiente" value={formatMoney(sum(open, "outstanding"))} hint={`${open.length} cuenta(s) abiertas`} tone="info" loading={query.isLoading} />
        <KpiCard label="Vencido" value={formatMoney(sum(open.filter((r) => r.collectionPriority === "OVERDUE"), "outstanding"))} tone="danger" loading={query.isLoading} onClick={() => setFilters({ ...filters, priority: "OVERDUE" })} />
        <KpiCard label="Vence en ≤ 7 días" value={formatMoney(sum(open.filter((r) => ["DUE_TODAY", "DUE_SOON"].includes(r.collectionPriority)), "outstanding"))} tone="warning" loading={query.isLoading} onClick={() => setFilters({ ...filters, priority: "DUE_SOON" })} />
        <KpiCard label="Importe aplicado" value={formatMoney(sum(query.data || [], "applied"))} tone="success" loading={query.isLoading} />
      </div>
      <Card flush>
        <div className="toolbar">
          <div className="field"><label htmlFor="r-s">Estado</label><select id="r-s" className="select" value={filters.status} onChange={set("status")}><option value="ALL">Todos</option>{optionsFrom(RECEIVABLE_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
          <div className="field"><label htmlFor="r-p">Prioridad</label><select id="r-p" className="select" value={filters.priority} onChange={set("priority")}><option value="">Todas</option>{optionsFrom(PRIORITY).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
          <div className="field grow"><label htmlFor="r-c">Cliente</label><select id="r-c" className="select" value={filters.customerId} onChange={set("customerId")}><option value="">Todos</option>{(customers.data || []).map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}</select></div>
          <div className="field grow"><label htmlFor="r-pr">Proyecto</label><select id="r-pr" className="select" value={filters.projectId} onChange={set("projectId")}><option value="">Todos</option>{(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.projectCode} · {p.name}</option>)}</select></div>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={rows}
          empty={<EmptyState title="Sin cuentas por cobrar" />}
          columns={[
            { key: "customerName", header: "Cliente", render: (r) => <div className="row"><span className="cell-title">{r.customerName}</span><TestDataBadge show={isTestRecord(r.customerName)} /></div> },
            { key: "projectCode", header: "Proyecto", render: (r) => <button className="btn btn-ghost btn-sm mono" onClick={() => navigate(`/proyectos/${r.projectId}?tab=finance`)}>{r.projectCode}</button> },
            { key: "description", header: "Concepto" },
            { key: "issueDate", header: "Emisión", render: (r) => formatDate(r.issueDate) },
            { key: "dueDate", header: "Vencimiento", render: (r) => formatDate(r.dueDate) },
            { key: "amount", header: "Importe", align: "num", render: (r) => formatMoney(r.amount) },
            { key: "applied", header: "Aplicado", align: "num", render: (r) => formatMoney(r.applied) },
            { key: "outstanding", header: "Saldo", align: "num", render: (r) => <strong>{formatMoney(r.outstanding)}</strong> },
            { key: "status", header: "Estado", render: (r) => <StatusBadge map={RECEIVABLE_STATUS} value={r.status} /> },
            { key: "priority", header: "Prioridad", render: (r) => (["PAID", "CANCELLED"].includes(r.status) ? "—" : <StatusBadge map={PRIORITY} value={r.collectionPriority} />) }
          ]} />
      </Card>
      {modal === "receivable" && <ReceivableFormModal onClose={() => setModal(null)} />}
      {modal === "payment" && <CustomerPaymentModal onClose={() => setModal(null)} />}
    </div>
  );
}
