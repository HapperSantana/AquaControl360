import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Activity, ArrowDownCircle, ArrowUpCircle, Banknote, ClipboardList, Drill, FolderClock, HandCoins, Receipt, Users, Wallet } from "lucide-react";
import { customersApi, financeApi, operationsApi, projectsApi } from "../api/services.js";
import { useAuth } from "../auth/AuthContext.jsx";
import { Alert, Card, DataTable, KpiCard, PageHeader, StatusBadge, TestDataBadge } from "../components/ui/index.js";
import { BarChart, DonutChart } from "../components/charts/Charts.jsx";
import { COST_CATEGORY_LABEL, PRIORITY, PROJECT_STATUS, statusMeta } from "../lib/domain.js";
import { formatDate, formatMoney, formatMonth, isTestRecord, monthKey, formatMeters } from "../lib/format.js";

const PORTFOLIO_LIMIT = 25;
const moneyAxis = (v) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toLocaleString("es-MX", { maximumFractionDigits: 1 })}k` : `$${v}`);

export default function DashboardPage() {
  const { can, user } = useAuth();
  const navigate = useNavigate();

  // Conteos reales a partir de la paginación del listado de proyectos.
  const statusCounts = useQueries({
    queries: Object.keys(PROJECT_STATUS).map((status) => ({
      queryKey: ["projects", "count", status],
      queryFn: () => projectsApi.list({ status, pageSize: 1 }),
      enabled: can("projects.read"),
      select: (data) => data.pagination.total
    }))
  });
  const counts = Object.fromEntries(Object.keys(PROJECT_STATUS).map((status, index) => [status, statusCounts[index].data]));
  const countsLoading = statusCounts.some((q) => q.isLoading);

  const customers = useQuery({
    queryKey: ["customers", "count"],
    queryFn: () => customersApi.list({ pageSize: 1, isActive: "true" }),
    select: (data) => data.pagination.total,
    enabled: can("customers.read")
  });

  const finance = useQuery({ queryKey: ["finance", "dashboard", "all"], queryFn: () => financeApi.dashboard(), enabled: can("finance.dashboard.read") });
  const cashFlow = useQuery({ queryKey: ["finance", "cash-flow", "all"], queryFn: () => financeApi.cashFlow(), enabled: can("finance.cashflow.read") });
  const receivables = useQuery({ queryKey: ["finance", "receivables", "open-dashboard"], queryFn: () => financeApi.receivables(), enabled: can("finance.receivables.read"), select: (d) => d.receivables });

  // Cartera en ejecución: base para pozos en perforación, OT activas y costos.
  const active = useQuery({
    queryKey: ["projects", "list", "IN_PROGRESS", "dashboard"],
    queryFn: () => projectsApi.list({ status: "IN_PROGRESS", pageSize: PORTFOLIO_LIMIT }),
    enabled: can("projects.read")
  });
  const activeProjects = active.data?.projects || [];
  const wellsQueries = useQueries({
    queries: activeProjects.map((p) => ({ queryKey: ["projects", "wells", String(p.id), "DRILLING"], queryFn: () => projectsApi.wells(p.id, "DRILLING"), select: (d) => d.wells }))
  });
  const woQueries = useQueries({
    queries: activeProjects.map((p) => ({ queryKey: ["operations", String(p.id), "work-orders"], queryFn: () => operationsApi.workOrders(p.id), select: (d) => d.workOrders, enabled: can("operations.read") }))
  });
  const costQueries = useQueries({
    queries: activeProjects.map((p) => ({ queryKey: ["finance", "costs", String(p.id), "all"], queryFn: () => financeApi.projectCosts(p.id), select: (d) => d.costs, enabled: can("finance.projects.read") }))
  });

  const drillingWells = wellsQueries.flatMap((q, i) => (q.data || []).map((w) => ({ ...w, project: activeProjects[i] })));
  const activeWorkOrders = woQueries.flatMap((q) => (q.data || []).filter((wo) => ["SCHEDULED", "IN_PROGRESS", "PAUSED"].includes(wo.status)));
  const portfolioLoading = active.isLoading || wellsQueries.some((q) => q.isLoading);

  const costData = useMemo(() => {
    const byCategory = new Map();
    const byMonth = new Map();
    costQueries.forEach((q) => (q.data || []).filter((c) => c.status === "RECOGNIZED").forEach((cost) => {
      const label = COST_CATEGORY_LABEL[cost.categoryCode] || cost.categoryName;
      byCategory.set(label, (byCategory.get(label) || 0) + Number(cost.amount));
      const month = monthKey(cost.costDate);
      byMonth.set(month, (byMonth.get(month) || 0) + Number(cost.amount));
    }));
    return {
      categories: [...byCategory.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
      months: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, amount]) => ({ month, amount }))
    };
  }, [costQueries]);

  const cashByMonth = useMemo(() => {
    const map = new Map();
    (cashFlow.data?.movements || []).forEach((m) => {
      const key = monthKey(m.movementDate);
      const row = map.get(key) || { month: key, cashIn: 0, cashOut: 0 };
      if (m.direction === "IN") row.cashIn += m.amount; else row.cashOut += m.amount;
      map.set(key, row);
    });
    return [...map.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-12);
  }, [cashFlow.data]);

  const receivablesByPriority = useMemo(() => {
    const map = new Map();
    (receivables.data || []).filter((r) => !["PAID", "CANCELLED"].includes(r.status)).forEach((r) => {
      const label = statusMeta(PRIORITY, r.collectionPriority).label;
      map.set(label, (map.get(label) || 0) + Number(r.outstanding));
    });
    return [...map.entries()].map(([priority, outstanding]) => ({ priority, outstanding }));
  }, [receivables.data]);

  const statusChart = Object.entries(PROJECT_STATUS)
    .map(([status, meta]) => ({ status: meta.label, projects: counts[status] ?? 0 }))
    .filter((row) => row.projects > 0);

  const kpis = finance.data?.kpis;
  const firstName = user?.fullName?.split(" ")[0];

  return (
    <div className="stack-lg">
      <PageHeader
        title={`Hola${firstName ? `, ${firstName}` : ""}`}
        description="Panorama ejecutivo de la operación comercial, de campo y financiera de SOIL-MEX. Todos los indicadores provienen de la API en tiempo real."
      />

      {can("projects.read") && (
        <section className="kpi-grid" aria-label="Indicadores operativos">
          <KpiCard label="Proyectos activos" value={counts.IN_PROGRESS ?? "—"} hint="Estado IN_PROGRESS" icon={Activity} tone="water" loading={countsLoading} onClick={() => navigate("/proyectos?status=IN_PROGRESS")} />
          <KpiCard label="Proyectos pendientes" value={countsLoading ? "—" : (counts.PLANNED ?? 0) + (counts.LEAD ?? 0) + (counts.ON_HOLD ?? 0)} hint="Planeados, prospecto o en pausa" icon={FolderClock} tone="navy" loading={countsLoading} onClick={() => navigate("/proyectos?status=PLANNED")} />
          {can("customers.read") && <KpiCard label="Clientes registrados" value={customers.data ?? "—"} hint="Clientes activos" icon={Users} tone="info" loading={customers.isLoading} onClick={() => navigate("/comercial/clientes")} />}
          <KpiCard label="Pozos en perforación" value={drillingWells.length} hint={`En proyectos en ejecución${activeProjects.length >= PORTFOLIO_LIMIT ? ` (primeros ${PORTFOLIO_LIMIT})` : ""}`} icon={Drill} tone="water" loading={portfolioLoading} />
          {can("operations.read") && <KpiCard label="Órdenes de trabajo activas" value={activeWorkOrders.length} hint="Programadas, en ejecución o en pausa" icon={ClipboardList} tone="info" loading={portfolioLoading || woQueries.some((q) => q.isLoading)} onClick={() => navigate("/operaciones/ordenes")} />}
        </section>
      )}

      {can("finance.dashboard.read") && (
        <section className="stack" aria-label="Indicadores financieros">
          {finance.isError && <Alert tone="danger">{finance.error.message}</Alert>}
          <div className="kpi-grid">
            <KpiCard label="Costos reconocidos" value={formatMoney(kpis?.recognizedCosts)} hint="Costo de proyectos (no es salida de efectivo)" icon={Receipt} tone="warning" loading={finance.isLoading} />
            <KpiCard label="Cuentas por cobrar" value={formatMoney(kpis?.openReceivables)} hint={kpis ? `${kpis.receivables} abiertas · vencido ${formatMoney(kpis.overdueReceivables)}` : null} icon={HandCoins} tone="info" loading={finance.isLoading} onClick={() => navigate("/finanzas/cuentas-por-cobrar")} />
            <KpiCard label="Cuentas por pagar" value={formatMoney(kpis?.openPayables)} hint={kpis ? `${kpis.payableInvoices} facturas · vencido ${formatMoney(kpis.overduePayables)}` : null} icon={Wallet} tone="danger" loading={finance.isLoading} onClick={() => navigate("/finanzas/cuentas-por-pagar")} />
            <KpiCard label="Cobros recibidos" value={formatMoney(kpis?.customerCollections)} hint="Entradas de efectivo" icon={ArrowDownCircle} tone="success" loading={finance.isLoading} onClick={() => navigate("/finanzas/cobros")} />
            <KpiCard label="Salidas de efectivo" value={formatMoney(kpis?.cashOut)} hint="Proveedores, gastos y nómina" icon={ArrowUpCircle} tone="warning" loading={finance.isLoading} />
            <KpiCard label="Flujo neto de efectivo" value={formatMoney(kpis?.netCashFlow)} hint="Entradas − salidas" icon={Banknote} tone={Number(kpis?.netCashFlow) < 0 ? "danger" : "success"} loading={finance.isLoading} onClick={() => navigate("/finanzas/flujo-de-efectivo")} />
          </div>
        </section>
      )}

      <div className="grid grid-2">
        {can("finance.cashflow.read") && (
          <Card title="Entradas y salidas de efectivo" subtitle="Movimientos reales por mes (últimos 12 meses con actividad)">
            <BarChart data={cashByMonth} xKey="month" labelFormatter={formatMonth} formatValue={(v) => formatMoney(v)} formatAxis={moneyAxis}
              series={[{ key: "cashIn", name: "Entradas" }, { key: "cashOut", name: "Salidas" }]} emptyText="Aún no hay cobros ni pagos registrados." />
          </Card>
        )}
        {can("projects.read") && (
          <Card title="Estado de proyectos" subtitle="Número de proyectos por estado">
            <BarChart data={statusChart} xKey="status" formatValue={(v) => `${v}`} series={[{ key: "projects", name: "Proyectos" }]} />
          </Card>
        )}
        {can("finance.projects.read") && (
          <Card title="Distribución de costos por categoría" subtitle="Costos reconocidos de proyectos en ejecución">
            <DonutChart data={costData.categories} formatValue={(v) => formatMoney(v)} />
          </Card>
        )}
        {can("finance.projects.read") && (
          <Card title="Evolución de costos reconocidos" subtitle="Por mes, proyectos en ejecución">
            <BarChart data={costData.months} xKey="month" labelFormatter={formatMonth} formatValue={(v) => formatMoney(v)} formatAxis={moneyAxis}
              series={[{ key: "amount", name: "Costos reconocidos", color: "#eb6834" }]} emptyText="No hay costos reconocidos en los proyectos en ejecución." />
          </Card>
        )}
        {can("finance.receivables.read") && (
          <Card title="Cuentas pendientes de cobro" subtitle="Saldo pendiente por prioridad de cobranza">
            <BarChart data={receivablesByPriority} xKey="priority" formatValue={(v) => formatMoney(v)} formatAxis={moneyAxis}
              series={[{ key: "outstanding", name: "Saldo pendiente" }]} emptyText="No hay cuentas por cobrar pendientes." />
          </Card>
        )}
        {can("projects.read") && (
          <Card title="Pozos en perforación" subtitle="Acceso rápido al expediente" flush>
            <DataTable
              loading={portfolioLoading}
              rows={drillingWells}
              onRowClick={(w) => navigate(`/pozos/${w.id}`)}
              empty={<div className="state"><p>No hay pozos en perforación en proyectos activos.</p></div>}
              columns={[
                { key: "wellCode", header: "Pozo", render: (w) => <span className="cell-title">{w.wellCode}</span> },
                { key: "project", header: "Proyecto", render: (w) => (<div><div>{w.project.projectCode}</div><div className="cell-sub">{w.project.customerName}</div>{isTestRecord(w.project.customerName, w.project.name) && <TestDataBadge />}</div>) },
                { key: "depth", header: "Profundidad", align: "num", render: (w) => `${formatMeters(w.actualDepthM ?? 0)}${w.plannedDepthM ? ` / ${formatMeters(w.plannedDepthM)}` : ""}` },
                { key: "updated", header: "Actualizado", render: (w) => formatDate(w.updatedAt) }
              ]}
            />
          </Card>
        )}
      </div>

      {can("projects.read") && (
        <Card title="Proyectos en ejecución" flush actions={<StatusBadge map={PROJECT_STATUS} value="IN_PROGRESS" />}>
          <DataTable
            loading={active.isLoading}
            error={active.error}
            rows={activeProjects}
            onRowClick={(p) => navigate(`/proyectos/${p.id}`)}
            columns={[
              { key: "projectCode", header: "Código", render: (p) => <span className="cell-title mono">{p.projectCode}</span> },
              { key: "name", header: "Proyecto", render: (p) => <div><div className="cell-title">{p.name}</div><div className="cell-sub">{p.customerName}</div></div> },
              { key: "test", header: "", render: (p) => <TestDataBadge show={isTestRecord(p.customerName, p.name)} /> },
              { key: "wells", header: "Pozos", align: "num", render: (p) => p.wellsCount },
              { key: "amount", header: "Importe contratado", align: "num", render: (p) => formatMoney(p.contractedAmount) }
            ]}
          />
        </Card>
      )}
    </div>
  );
}
