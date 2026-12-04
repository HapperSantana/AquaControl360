import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownCircle, ArrowUpCircle, Banknote } from "lucide-react";
import { financeApi } from "../../api/services.js";
import { Badge, Card, DataTable, EmptyState, KpiCard, PageHeader, QueryState } from "../../components/ui/index.js";
import { BarChart } from "../../components/charts/Charts.jsx";
import { CASH_SOURCES } from "../../lib/domain.js";
import { formatDate, formatMoney, formatMonth, monthKey } from "../../lib/format.js";
import { qk, useProjectOptions } from "../../lib/queries.js";
import { DateRange } from "./FinanceDashboardPage.jsx";

export default function CashFlowPage() {
  const [range, setRange] = useState({ fromDate: "", toDate: "" });
  const [direction, setDirection] = useState("");
  const [projectId, setProjectId] = useState("");
  const projects = useProjectOptions();
  const query = useQuery({ queryKey: [...qk.finance, "cash-flow", range], queryFn: () => financeApi.cashFlow({ fromDate: range.fromDate || undefined, toDate: range.toDate || undefined }) });
  const projectCode = (id) => (projects.data || []).find((p) => p.id === id)?.projectCode || (id ? `#${id}` : "—");

  const monthly = useMemo(() => {
    const map = new Map();
    (query.data?.movements || []).forEach((m) => {
      const key = monthKey(m.movementDate);
      const row = map.get(key) || { month: key, cashIn: 0, cashOut: 0 };
      if (m.direction === "IN") row.cashIn += m.amount; else row.cashOut += m.amount;
      map.set(key, row);
    });
    return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
  }, [query.data]);

  return (
    <div className="stack-lg">
      <PageHeader title="Flujo de efectivo" description="Entradas (cobros) y salidas reales (pagos a proveedores, gastos y nómina). No incluye costos reconocidos sin pago." actions={<DateRange value={range} onChange={setRange} />} />
      <QueryState query={query}>
        {({ totals, movements }) => {
          const rows = movements.filter((m) => (!direction || m.direction === direction) && (!projectId || String(m.projectId) === projectId));
          return (
            <div className="stack-lg">
              <div className="kpi-grid">
                <KpiCard label="Entradas" value={formatMoney(totals.cashIn)} icon={ArrowDownCircle} tone="success" />
                <KpiCard label="Salidas" value={formatMoney(totals.cashOut)} icon={ArrowUpCircle} tone="warning" />
                <KpiCard label="Flujo neto" value={formatMoney(totals.netCashFlow)} icon={Banknote} tone={totals.netCashFlow < 0 ? "danger" : "success"} />
              </div>
              <Card title="Entradas y salidas por mes">
                <BarChart data={monthly} xKey="month" labelFormatter={formatMonth} formatValue={(v) => formatMoney(v)}
                  series={[{ key: "cashIn", name: "Entradas" }, { key: "cashOut", name: "Salidas" }]} emptyText="No hay movimientos de efectivo en el periodo." />
              </Card>
              <Card title="Movimientos" flush>
                <div className="toolbar">
                  <div className="field"><label htmlFor="cf-d">Tipo</label><select id="cf-d" className="select" value={direction} onChange={(e) => setDirection(e.target.value)}><option value="">Entradas y salidas</option><option value="IN">Entradas</option><option value="OUT">Salidas</option></select></div>
                  <div className="field grow"><label htmlFor="cf-p">Proyecto asociado</label><select id="cf-p" className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">Todos</option>{(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.projectCode} · {p.name}</option>)}</select></div>
                </div>
                <DataTable rows={rows} rowKey={(m, i) => `${m.source}-${m.reference}-${i}`}
                  empty={<EmptyState title="Sin movimientos" />}
                  columns={[
                    { key: "movementDate", header: "Fecha", render: (m) => formatDate(m.movementDate) },
                    { key: "direction", header: "Tipo", render: (m) => <Badge tone={m.direction === "IN" ? "success" : "warning"}>{m.direction === "IN" ? "Entrada" : "Salida"}</Badge> },
                    { key: "source", header: "Origen", render: (m) => CASH_SOURCES[m.source] || m.source },
                    { key: "description", header: "Descripción" },
                    { key: "reference", header: "Referencia", render: (m) => <span className="mono small">{m.reference}</span> },
                    { key: "projectId", header: "Proyecto", render: (m) => <span className="mono">{projectCode(m.projectId)}</span> },
                    { key: "amount", header: "Importe", align: "num", render: (m) => <strong style={{ color: m.direction === "IN" ? "var(--green-600)" : "var(--gray-900)" }}>{m.direction === "IN" ? "+" : "−"}{formatMoney(m.amount)}</strong> }
                  ]} />
              </Card>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
