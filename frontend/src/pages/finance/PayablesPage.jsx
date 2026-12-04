import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CreditCard, Eye, Plus } from "lucide-react";
import { financeApi } from "../../api/services.js";
import { Can, useAuth } from "../../auth/AuthContext.jsx";
import { Button, Card, DataTable, DetailList, EmptyState, ErrorState, KpiCard, Loader, Modal, PageHeader, Pagination, StatusBadge } from "../../components/ui/index.js";
import { PAYABLE_STATUS, PAYMENT_METHOD_LABEL, PRIORITY, optionsFrom } from "../../lib/domain.js";
import { formatDate, formatMoney, formatQuantity } from "../../lib/format.js";
import { qk, useProjectOptions, useSuppliers } from "../../lib/queries.js";
import { PaymentModal, SupplierInvoiceModal } from "../../components/domain/FinanceForms.jsx";

function InvoiceDetailModal({ invoiceId, onClose, onPay }) {
  const { can } = useAuth();
  const query = useQuery({ queryKey: [...qk.finance, "payable", String(invoiceId)], queryFn: () => financeApi.payable(invoiceId) });
  return (
    <Modal open size="lg" title="Factura de proveedor" onClose={onClose}
      footer={query.data && can("finance.payables.manage") && !["PAID", "CANCELLED", "DISPUTED"].includes(query.data.invoice.status)
        ? <Button icon={CreditCard} onClick={() => onPay(query.data.invoice)}>Registrar pago</Button> : null}>
      {query.isLoading ? <Loader /> : query.isError ? <ErrorState error={query.error} /> : (
        <div className="stack">
          <DetailList items={[
            { label: "Folio", value: query.data.invoice.invoiceNumber },
            { label: "Estado", value: <StatusBadge map={PAYABLE_STATUS} value={query.data.invoice.status} /> },
            { label: "Emisión", value: formatDate(query.data.invoice.issueDate) },
            { label: "Vencimiento", value: formatDate(query.data.invoice.dueDate) },
            { label: "Total", value: formatMoney(query.data.invoice.totalAmount) },
            { label: "Pagado", value: formatMoney(query.data.invoice.paidAmount) },
            { label: "Saldo", value: <strong>{formatMoney(query.data.invoice.balance)}</strong> }
          ]} />
          <h3>Conceptos</h3>
          <DataTable rows={query.data.lines} columns={[
            { key: "description", header: "Concepto" },
            { key: "projectCode", header: "Proyecto", render: (l) => l.projectCode || "—" },
            { key: "costEntryId", header: "Costo vinculado", render: (l) => (l.costEntryId ? `#${l.costEntryId}` : "—") },
            { key: "quantity", header: "Cant.", align: "num", render: (l) => formatQuantity(l.quantity) },
            { key: "lineAmount", header: "Importe", align: "num", render: (l) => formatMoney(l.lineAmount) }
          ]} />
          <h3>Pagos realizados</h3>
          <DataTable rows={query.data.payments} empty={<EmptyState title="Sin pagos" />} columns={[
            { key: "paymentDate", header: "Fecha", render: (p) => formatDate(p.paymentDate) },
            { key: "paymentMethod", header: "Método", render: (p) => PAYMENT_METHOD_LABEL[p.paymentMethod] || p.paymentMethod },
            { key: "bankReference", header: "Referencia", render: (p) => p.bankReference || "—" },
            { key: "amount", header: "Importe", align: "num", render: (p) => formatMoney(p.amount) }
          ]} />
        </div>
      )}
    </Modal>
  );
}

export default function PayablesPage() {
  const { can } = useAuth();
  const [filters, setFilters] = useState({ status: "ALL", supplierId: "", projectId: "", dueAfter: "", dueBefore: "" });
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null);
  const suppliers = useSuppliers();
  const projects = useProjectOptions();
  useEffect(() => setPage(1), [filters]);
  const query = useQuery({
    queryKey: [...qk.finance, "payables", filters, page],
    queryFn: () => financeApi.payables({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page, pageSize: 20 }),
    placeholderData: keepPreviousData
  });
  const invoices = query.data?.invoices || [];
  const open = invoices.filter((i) => !["PAID", "CANCELLED"].includes(i.status));
  const set = (key) => (e) => setFilters({ ...filters, [key]: e.target.value });

  return (
    <div className="stack-lg">
      <PageHeader title="Cuentas por pagar" description="Facturas de proveedores, vencimientos y pagos realizados. Registrar una factura no duplica costos ya reconocidos."
        actions={<Can permission="finance.payables.manage"><Button icon={Plus} onClick={() => setModal({ type: "new" })}>Registrar factura</Button></Can>} />
      <div className="kpi-grid">
        <KpiCard label="Saldo pendiente (página)" value={formatMoney(open.reduce((s, i) => s + Number(i.outstanding), 0))} tone="warning" loading={query.isLoading} />
        <KpiCard label="Vencido (página)" value={formatMoney(open.filter((i) => i.paymentPriority === "OVERDUE").reduce((s, i) => s + Number(i.outstanding), 0))} tone="danger" loading={query.isLoading} />
        <KpiCard label="Pagado (página)" value={formatMoney(invoices.reduce((s, i) => s + Number(i.paidAmount), 0))} tone="success" loading={query.isLoading} />
      </div>
      <Card flush>
        <div className="toolbar">
          <div className="field"><label htmlFor="p-s">Estado</label><select id="p-s" className="select" value={filters.status} onChange={set("status")}><option value="ALL">Todos</option>{optionsFrom(PAYABLE_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
          <div className="field grow"><label htmlFor="p-sup">Proveedor</label><select id="p-sup" className="select" value={filters.supplierId} onChange={set("supplierId")}><option value="">Todos</option>{(suppliers.data || []).map((s) => <option key={s.id} value={s.id}>{s.businessName}</option>)}</select></div>
          <div className="field grow"><label htmlFor="p-pr">Proyecto</label><select id="p-pr" className="select" value={filters.projectId} onChange={set("projectId")}><option value="">Todos</option>{(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.projectCode}</option>)}</select></div>
          <div className="field"><label htmlFor="p-da">Vence desde</label><input id="p-da" type="date" className="input" value={filters.dueAfter} onChange={set("dueAfter")} /></div>
          <div className="field"><label htmlFor="p-db">Vence hasta</label><input id="p-db" type="date" className="input" value={filters.dueBefore} onChange={set("dueBefore")} /></div>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={invoices} onRowClick={(i) => setModal({ type: "detail", id: i.id })}
          empty={<EmptyState title="Sin facturas de proveedor" />}
          columns={[
            { key: "invoiceNumber", header: "Folio", render: (i) => <span className="mono cell-title">{i.invoiceNumber}</span> },
            { key: "supplierName", header: "Proveedor" },
            { key: "issueDate", header: "Emisión", render: (i) => formatDate(i.issueDate) },
            { key: "dueDate", header: "Vencimiento", render: (i) => formatDate(i.dueDate) },
            { key: "totalAmount", header: "Total", align: "num", render: (i) => formatMoney(i.totalAmount) },
            { key: "paidAmount", header: "Pagado", align: "num", render: (i) => formatMoney(i.paidAmount) },
            { key: "outstanding", header: "Saldo", align: "num", render: (i) => <strong>{formatMoney(i.outstanding)}</strong> },
            { key: "status", header: "Estado", render: (i) => <StatusBadge map={PAYABLE_STATUS} value={i.status} /> },
            { key: "priority", header: "Prioridad", render: (i) => (["PAID", "CANCELLED"].includes(i.status) ? "—" : <StatusBadge map={PRIORITY} value={i.paymentPriority} />) },
            { key: "actions", header: "", className: "actions", render: (i) => (
              <>
                <Button size="sm" variant="ghost" icon={Eye} onClick={() => setModal({ type: "detail", id: i.id })} aria-label="Ver detalle" />
                {can("finance.payables.manage") && !["PAID", "CANCELLED", "DISPUTED"].includes(i.status) && <Button size="sm" variant="secondary" icon={CreditCard} onClick={() => setModal({ type: "pay", invoice: { ...i, balance: Number(i.outstanding) } })}>Pagar</Button>}
              </>
            ) }
          ]} />
        <Pagination pagination={query.data?.pagination} onPage={setPage} />
      </Card>
      {modal?.type === "new" && <SupplierInvoiceModal onClose={() => setModal(null)} />}
      {modal?.type === "detail" && <InvoiceDetailModal invoiceId={modal.id} onClose={() => setModal(null)} onPay={(invoice) => setModal({ type: "pay", invoice })} />}
      {modal?.type === "pay" && (
        <PaymentModal title={`Pago a proveedor · ${modal.invoice.invoiceNumber}`} maxAmount={Number(modal.invoice.balance)}
          onSubmit={(payload) => financeApi.payPayable(modal.invoice.id, payload)} onClose={() => setModal(null)} />
      )}
    </div>
  );
}
