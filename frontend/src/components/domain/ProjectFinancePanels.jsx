import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CreditCard, Eye, HandCoins, Pencil, Plus } from "lucide-react";
import { financeApi, operationsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { Alert, Badge, Button, Card, ConfirmDialog, DataTable, DetailList, EmptyState, ErrorState, KpiCard, Loader, Modal, StatusBadge, useApiMutation } from "../ui/index.js";
import { DonutChart } from "../charts/Charts.jsx";
import {
  BUDGET_STATUS, COST_CATEGORY_LABEL, COST_SOURCE, EXPENSE_PAYMENT_STATUS, PAYMENT_METHOD_LABEL, PRIORITY, RECEIVABLE_STATUS
} from "../../lib/domain.js";
import { formatDate, formatMeters, formatMoney, formatPercent, formatQuantity } from "../../lib/format.js";
import { qk, useFinanceSummary } from "../../lib/queries.js";
import { BudgetEditorModal, CustomerPaymentModal, ManualCostModal, PaymentModal, ReceivableFormModal } from "./FinanceForms.jsx";

/* ------------------------------- Costos ------------------------------- */
export function CostsPanel({ projectId }) {
  const { can } = useAuth();
  const [range, setRange] = useState({ fromDate: "", toDate: "" });
  const [modal, setModal] = useState(null);
  const costs = useQuery({
    queryKey: [...qk.finance, "costs", String(projectId), range],
    queryFn: () => financeApi.projectCosts(projectId, { fromDate: range.fromDate || undefined, toDate: range.toDate || undefined }),
    select: (d) => d.costs,
    enabled: can("finance.projects.read")
  });
  const expenses = useQuery({ queryKey: [...qk.finance, "expenses", String(projectId)], queryFn: () => financeApi.projectExpenses(projectId), select: (d) => d.expenses.filter((e) => e.manualExpenseId), enabled: can("finance.projects.read") });

  if (!can("finance.projects.read")) return <Alert tone="warning">Tu rol no tiene permiso para consultar costos (finance.projects.read).</Alert>;
  const recognized = (costs.data || []).filter((c) => c.status === "RECOGNIZED");
  const total = recognized.reduce((s, c) => s + Number(c.amount), 0);
  const byCategory = Object.values(recognized.reduce((acc, c) => {
    const key = c.categoryCode;
    acc[key] = acc[key] || { name: COST_CATEGORY_LABEL[key] || c.categoryName, value: 0 };
    acc[key].value += Number(c.amount);
    return acc;
  }, {})).sort((a, b) => b.value - a.value);

  return (
    <div className="stack-lg">
      <Alert tone="info">Los <strong>costos reconocidos</strong> miden el consumo económico del proyecto (combustible, fluidos, mano de obra, maquinaria, proveedores y gastos). No equivalen a salidas de efectivo: el pago se controla en cuentas por pagar.</Alert>
      <div className="grid grid-2">
        <Card title="Distribución por categoría" subtitle={`Total reconocido ${formatMoney(total)}`}>
          <DonutChart data={byCategory} formatValue={(v) => formatMoney(v)} />
        </Card>
        <Card title="Resumen por categoría" flush>
          <DataTable rows={byCategory} rowKey="name" loading={costs.isLoading}
            empty={<EmptyState title="Sin costos" />}
            columns={[
              { key: "name", header: "Categoría" },
              { key: "value", header: "Importe", align: "num", render: (r) => formatMoney(r.value) },
              { key: "pct", header: "%", align: "num", render: (r) => formatPercent(total ? (r.value / total) * 100 : 0) }
            ]} />
        </Card>
      </div>
      <Card title="Partidas de costo" flush actions={can("finance.costs.manage") ? <Button size="sm" icon={Plus} onClick={() => setModal({ type: "cost" })}>Registrar gasto</Button> : null}>
        <div className="toolbar">
          <div className="field"><label htmlFor="c-from">Desde</label><input id="c-from" type="date" className="input" value={range.fromDate} onChange={(e) => setRange({ ...range, fromDate: e.target.value })} /></div>
          <div className="field"><label htmlFor="c-to">Hasta</label><input id="c-to" type="date" className="input" value={range.toDate} onChange={(e) => setRange({ ...range, toDate: e.target.value })} /></div>
        </div>
        <DataTable loading={costs.isLoading} error={costs.error} onRetry={costs.refetch} rows={costs.data}
          empty={<EmptyState title="Sin partidas de costo en el periodo" />}
          columns={[
            { key: "costDate", header: "Fecha", render: (c) => formatDate(c.costDate) },
            { key: "category", header: "Categoría", render: (c) => COST_CATEGORY_LABEL[c.categoryCode] || c.categoryName },
            { key: "description", header: "Descripción", render: (c) => <div><div>{c.description}</div><div className="cell-sub">{COST_SOURCE[c.sourceModule] || c.sourceModule} · {c.createdBy}</div></div> },
            { key: "quantity", header: "Cantidad", align: "num", render: (c) => formatQuantity(c.quantity, c.unit) },
            { key: "unitCost", header: "Costo unit.", align: "num", render: (c) => formatMoney(c.unitCost) },
            { key: "amount", header: "Importe", align: "num", render: (c) => <strong>{formatMoney(c.amount)}</strong> },
            { key: "status", header: "Estado", render: (c) => <Badge tone={c.status === "RECOGNIZED" ? "success" : "neutral"}>{c.status === "RECOGNIZED" ? "Reconocido" : c.status}</Badge> }
          ]} />
      </Card>
      <Card title="Gastos manuales y su pago" subtitle="Pagos de gastos registrados directamente (salidas de efectivo)" flush>
        <DataTable loading={expenses.isLoading} error={expenses.error} rows={expenses.data} rowKey="costEntryId"
          empty={<EmptyState title="Sin gastos manuales" />}
          columns={[
            { key: "costDate", header: "Fecha", render: (e) => formatDate(e.costDate) },
            { key: "description", header: "Gasto", render: (e) => <div><div>{e.description}</div><div className="cell-sub">{[e.expenseNumber, e.supplierName].filter(Boolean).join(" · ")}</div></div> },
            { key: "categoryName", header: "Categoría", render: (e) => COST_CATEGORY_LABEL[e.categoryCode] || e.categoryName },
            { key: "amount", header: "Importe", align: "num", render: (e) => formatMoney(e.amount) },
            { key: "paymentStatus", header: "Pago", render: (e) => <StatusBadge map={EXPENSE_PAYMENT_STATUS} value={e.paymentStatus} /> },
            { key: "actions", header: "", className: "actions", render: (e) => (can("finance.payables.manage") && ["UNPAID", "PARTIALLY_PAID"].includes(e.paymentStatus)
              ? <Button size="sm" variant="secondary" icon={CreditCard} onClick={() => setModal({ type: "pay", expense: e })}>Registrar pago</Button> : null) }
          ]} />
      </Card>
      {modal?.type === "cost" && <ManualCostModal projectId={projectId} onClose={() => setModal(null)} />}
      {modal?.type === "pay" && (
        <PaymentModal title="Pago de gasto manual" description={`${modal.expense.description} · ${formatMoney(modal.expense.amount)}`}
          maxAmount={modal.expense.paymentStatus === "UNPAID" ? Number(modal.expense.amount) : null}
          onSubmit={(payload) => financeApi.payManualExpense(modal.expense.manualExpenseId, payload)} onClose={() => setModal(null)} />
      )}
    </div>
  );
}

/* ----------------------------- Presupuestos ---------------------------- */
function BudgetDetailModal({ budgetId, onClose }) {
  const query = useQuery({ queryKey: [...qk.finance, "budget", String(budgetId)], queryFn: () => financeApi.budget(budgetId), select: (d) => d.budget });
  return (
    <Modal open size="lg" title="Detalle de presupuesto" onClose={onClose}>
      {query.isLoading ? <Loader /> : query.isError ? <ErrorState error={query.error} /> : (
        <div className="stack">
          <DetailList items={[
            { label: "Versión", value: `v${query.data.versionNumber}` },
            { label: "Estado", value: <StatusBadge map={BUDGET_STATUS} value={query.data.status} /> },
            { label: "Fecha", value: formatDate(query.data.budgetDate) },
            { label: "Aprobado", value: query.data.approvedAt ? formatDate(query.data.approvedAt) : "—" },
            { label: "Total", value: formatMoney(query.data.totalAmount) }
          ]} />
          <DataTable rows={query.data.lines} columns={[
            { key: "categoryName", header: "Categoría", render: (l) => COST_CATEGORY_LABEL[l.categoryCode] || l.categoryName },
            { key: "description", header: "Descripción" },
            { key: "quantity", header: "Cantidad", align: "num", render: (l) => formatQuantity(l.quantity, l.unit) },
            { key: "unitCost", header: "Costo unit.", align: "num", render: (l) => formatMoney(l.unitCost) },
            { key: "lineAmount", header: "Importe", align: "num", render: (l) => formatMoney(l.lineAmount) }
          ]} />
        </div>
      )}
    </Modal>
  );
}

function BudgetEditLoader({ budgetId, projectId, onClose }) {
  const query = useQuery({ queryKey: [...qk.finance, "budget", String(budgetId)], queryFn: () => financeApi.budget(budgetId), select: (d) => d.budget });
  if (query.isLoading) return <Modal open title="Cargando presupuesto" onClose={onClose}><Loader /></Modal>;
  if (query.isError) return <Modal open title="Presupuesto" onClose={onClose}><ErrorState error={query.error} /></Modal>;
  return <BudgetEditorModal projectId={projectId} budget={query.data} onClose={onClose} />;
}

export function BudgetsPanel({ projectId }) {
  const { can } = useAuth();
  const [modal, setModal] = useState(null);
  const budgets = useQuery({ queryKey: [...qk.finance, "budgets", String(projectId)], queryFn: () => financeApi.budgets(projectId), select: (d) => d.budgets, enabled: can("finance.projects.read") });
  const summary = useFinanceSummary(projectId);
  const approve = useApiMutation((id) => financeApi.approveBudget(id), { invalidate: [qk.finance], onSuccess: () => setModal(null) });
  const variance = summary.data?.summary?.budgetVariance;
  return (
    <div className="stack-lg">
      {variance && (
        <div className="kpi-grid">
          <KpiCard label="Presupuesto aprobado" value={formatMoney(summary.data.summary.approvedBudget)} tone="info" />
          <KpiCard label="Costos reconocidos" value={formatMoney(summary.data.summary.recognizedCosts)} tone="warning" />
          <KpiCard label="Variación" value={formatMoney(variance.amount)} hint={variance.percentage != null ? formatPercent(variance.percentage) : null}
            tone={variance.condition === "OVER_BUDGET" ? "danger" : "success"} />
          <KpiCard label="Condición" value={variance.condition === "OVER_BUDGET" ? "Sobre presupuesto" : variance.condition === "UNDER_BUDGET" ? "Dentro de presupuesto" : "En presupuesto"} tone={variance.condition === "OVER_BUDGET" ? "danger" : "success"} />
        </div>
      )}
      <Card title="Versiones de presupuesto" subtitle="Aprobar una versión sustituye a la aprobada anterior; las aprobadas son inmutables" flush
        actions={can("finance.budgets.manage") ? <Button size="sm" icon={Plus} onClick={() => setModal({ type: "new" })}>Nuevo presupuesto</Button> : null}>
        <DataTable loading={budgets.isLoading} error={budgets.error} rows={budgets.data}
          empty={<EmptyState title="Sin presupuestos" description="Registra un presupuesto para comparar costos reconocidos contra lo planeado." />}
          columns={[
            { key: "versionNumber", header: "Versión", render: (b) => <strong>v{b.versionNumber}</strong> },
            { key: "budgetDate", header: "Fecha", render: (b) => formatDate(b.budgetDate) },
            { key: "status", header: "Estado", render: (b) => <StatusBadge map={BUDGET_STATUS} value={b.status} /> },
            { key: "approvedAt", header: "Aprobado", render: (b) => (b.approvedAt ? formatDate(b.approvedAt) : "—") },
            { key: "totalAmount", header: "Total", align: "num", render: (b) => <strong>{formatMoney(b.totalAmount)}</strong> },
            { key: "actions", header: "", className: "actions", render: (b) => (
              <>
                <Button size="sm" variant="ghost" icon={Eye} onClick={() => setModal({ type: "view", id: b.id })}>Ver</Button>
                {b.status === "DRAFT" && can("finance.budgets.manage") && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal({ type: "edit", id: b.id })}>Editar</Button>}
                {b.status === "DRAFT" && can("finance.budgets.manage") && <Button size="sm" variant="success" icon={CheckCircle2} onClick={() => setModal({ type: "approve", budget: b })}>Aprobar</Button>}
              </>
            ) }
          ]} />
      </Card>
      {modal?.type === "new" && <BudgetEditorModal projectId={projectId} onClose={() => setModal(null)} />}
      {modal?.type === "edit" && <BudgetEditLoader budgetId={modal.id} projectId={projectId} onClose={() => setModal(null)} />}
      {modal?.type === "view" && <BudgetDetailModal budgetId={modal.id} onClose={() => setModal(null)} />}
      <ConfirmDialog open={modal?.type === "approve"} title={`Aprobar presupuesto v${modal?.budget?.versionNumber}`} tone="success" confirmLabel="Aprobar"
        message="El presupuesto quedará inmutable y sustituirá a la versión aprobada vigente." busy={approve.isPending}
        onClose={() => setModal(null)} onConfirm={() => approve.mutate(modal.budget.id)} />
    </div>
  );
}


/* --------------------------- Finanzas proyecto ------------------------- */
export function ProjectFinancePanel({ project }) {
  const { can } = useAuth();
  const [modal, setModal] = useState(null);
  const summary = useFinanceSummary(project.id);
  const receivables = useQuery({ queryKey: [...qk.finance, "receivables", "project", String(project.id)], queryFn: () => financeApi.receivables({ projectId: project.id }), select: (d) => d.receivables, enabled: can("finance.receivables.read") });
  const payments = useQuery({ queryKey: [...qk.finance, "payments", "project", String(project.id)], queryFn: () => financeApi.customerPayments({ projectId: project.id }), select: (d) => d.payments, enabled: can("finance.collections.read") });
  const s = summary.data?.summary;

  return (
    <div className="stack-lg">
      {can("finance.projects.read") && (
        summary.isLoading ? <Loader /> : summary.isError ? <ErrorState error={summary.error} onRetry={summary.refetch} /> : (
          <>
            <div className="kpi-grid">
              <KpiCard label="Importe contratado" value={formatMoney(s.contractedAmount)} tone="navy" />
              <KpiCard label="Costos reconocidos" value={formatMoney(s.recognizedCosts)} tone="warning" />
              <KpiCard label="Utilidad proyectada" value={formatMoney(s.projectedProfit)} hint="Contratado − costos reconocidos" tone={Number(s.projectedProfit) < 0 ? "danger" : "success"} />
              <KpiCard label="Margen proyectado" value={formatPercent(s.projectedMarginPercent)} tone={Number(s.projectedMarginPercent) < 0 ? "danger" : "success"} />
              <KpiCard label="Costo por metro" value={formatMoney(s.costPerDrilledMeter)} hint={`${formatMeters(s.metersDrilled)} perforados`} tone="water" />
              <KpiCard label="Cuentas por cobrar emitidas" value={formatMoney(s.receivablesCreated)} tone="info" />
              <KpiCard label="Cobros aplicados" value={formatMoney(s.collectionsApplied)} tone="success" />
              <KpiCard label="Saldo por cobrar" value={formatMoney(s.receivablesOutstanding)} tone={Number(s.receivablesOutstanding) > 0 ? "warning" : "success"} />
              <KpiCard label="Cobros recibidos" value={formatMoney(s.collectionsReceivedForProject)} hint={`Sin aplicar ${formatMoney(s.unappliedCustomerPayments)}`} tone="success" />
              <KpiCard label="Por pagar a proveedores" value={formatMoney(s.projectSupplierPayablesOutstanding)} tone="danger" />
            </div>
            <p className="muted small">Base de utilidad: importe contratado − costos reconocidos del proyecto. Es una estimación gerencial, no una utilidad contable o fiscal.</p>
          </>
        )
      )}
      {can("finance.receivables.read") && (
        <Card title="Cuentas por cobrar del proyecto" flush actions={can("finance.receivables.manage") ? <Button size="sm" icon={Plus} onClick={() => setModal("receivable")}>Nueva cuenta por cobrar</Button> : null}>
          <DataTable loading={receivables.isLoading} error={receivables.error} rows={receivables.data}
            empty={<EmptyState title="Sin cuentas por cobrar" />}
            columns={[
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
      )}
      {can("finance.collections.read") && (
        <Card title="Cobros registrados con este proyecto" flush actions={can("finance.collections.manage") ? <Button size="sm" variant="secondary" icon={HandCoins} onClick={() => setModal("payment")}>Registrar cobro</Button> : null}>
          <DataTable loading={payments.isLoading} error={payments.error} rows={payments.data}
            empty={<EmptyState title="Sin cobros asociados al proyecto" description="Los cobros sin proyecto aplicados a cuentas de este proyecto se reflejan en el resumen." />}
            columns={[
              { key: "paymentDate", header: "Fecha", render: (p) => formatDate(p.paymentDate) },
              { key: "paymentMethod", header: "Método", render: (p) => PAYMENT_METHOD_LABEL[p.paymentMethod] || p.paymentMethod },
              { key: "bankReference", header: "Referencia", render: (p) => p.bankReference || "—" },
              { key: "amount", header: "Importe", align: "num", render: (p) => <strong>{formatMoney(p.amount)}</strong> },
              { key: "allocatedAmount", header: "Aplicado", align: "num", render: (p) => formatMoney(p.allocatedAmount) },
              { key: "unappliedAmount", header: "Sin aplicar", align: "num", render: (p) => formatMoney(p.unappliedAmount) }
            ]} />
        </Card>
      )}
      {modal === "receivable" && <ReceivableFormModal project={project} onClose={() => setModal(null)} />}
      {modal === "payment" && <CustomerPaymentModal customerId={project.customerId} projectId={project.id} onClose={() => setModal(null)} />}
    </div>
  );
}

/** Resumen operativo (GET /operations/projects/:id/summary). */
export function useOperationsSummary(projectId) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.operations(projectId), "summary"], queryFn: () => operationsApi.summary(projectId), select: (d) => d.summary, enabled: can("costs.read") });
}
