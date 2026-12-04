import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { financeApi } from "../../api/services.js";
import { Alert, Card, DataTable, EmptyState, KpiCard, PageHeader, StatusBadge, TestDataBadge } from "../../components/ui/index.js";
import { BarChart } from "../../components/charts/Charts.jsx";
import { PROJECT_STATUS, optionsFrom } from "../../lib/domain.js";
import { formatMeters, formatMoney, formatPercent, isTestRecord } from "../../lib/format.js";
import { qk, useProjectOptions } from "../../lib/queries.js";

const moneyAxis = (v) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toLocaleString("es-MX", { maximumFractionDigits: 0 })}k` : `$${v}`);

export default function ProfitabilityReportPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState("IN_PROGRESS");
  const projects = useProjectOptions(status === "ALL" ? undefined : status);
  const summaries = useQueries({
    queries: (projects.data || []).map((p) => ({ queryKey: [...qk.finance, "summary", String(p.id)], queryFn: () => financeApi.projectSummary(p.id) }))
  });
  const loading = projects.isLoading || summaries.some((q) => q.isLoading);
  const rows = (projects.data || []).map((p, i) => ({ ...p, s: summaries[i]?.data?.summary })).filter((r) => r.s);
  const totals = rows.reduce((acc, r) => ({
    contracted: acc.contracted + Number(r.s.contractedAmount || 0),
    costs: acc.costs + Number(r.s.recognizedCosts || 0),
    outstanding: acc.outstanding + Number(r.s.receivablesOutstanding || 0)
  }), { contracted: 0, costs: 0, outstanding: 0 });
  const profit = totals.contracted - totals.costs;

  return (
    <div className="stack-lg">
      <PageHeader title="Rentabilidad de proyectos" description="Importe contratado frente a costos reconocidos por proyecto."
        actions={(
          <div className="field"><label htmlFor="pf-s">Estado</label>
            <select id="pf-s" className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="ALL">Todos</option>{optionsFrom(PROJECT_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        )} />
      <Alert tone="info">La utilidad proyectada es una estimación gerencial (importe contratado − costos reconocidos). No sustituye estados financieros ni la contabilidad fiscal.</Alert>
      <div className="kpi-grid">
        <KpiCard label="Importe contratado" value={formatMoney(totals.contracted)} tone="navy" loading={loading} />
        <KpiCard label="Costos reconocidos" value={formatMoney(totals.costs)} tone="warning" loading={loading} />
        <KpiCard label="Utilidad proyectada" value={formatMoney(profit)} tone={profit < 0 ? "danger" : "success"} loading={loading} />
        <KpiCard label="Margen proyectado" value={formatPercent(totals.contracted ? (profit / totals.contracted) * 100 : null)} tone={profit < 0 ? "danger" : "success"} loading={loading} />
        <KpiCard label="Saldo por cobrar" value={formatMoney(totals.outstanding)} tone="info" loading={loading} />
      </div>
      <Card title="Contratado vs. costos reconocidos" subtitle="Por proyecto">
        <BarChart data={rows.map((r) => ({ project: r.projectCode, contracted: Number(r.s.contractedAmount || 0), costs: Number(r.s.recognizedCosts || 0) }))}
          xKey="project" formatValue={(v) => formatMoney(v)} formatAxis={moneyAxis}
          series={[{ key: "contracted", name: "Importe contratado" }, { key: "costs", name: "Costos reconocidos" }]} />
      </Card>
      <Card title="Detalle por proyecto" flush>
        <DataTable loading={loading} error={projects.error} rows={rows} onRowClick={(r) => navigate(`/proyectos/${r.id}?tab=finance`)}
          empty={<EmptyState title="Sin proyectos en este estado" />}
          columns={[
            { key: "project", header: "Proyecto", render: (r) => <div><div className="mono cell-title">{r.projectCode}</div><div className="cell-sub row">{r.customerName}<TestDataBadge show={isTestRecord(r.customerName, r.name)} /></div></div> },
            { key: "status", header: "Estado", render: (r) => <StatusBadge map={PROJECT_STATUS} value={r.status} /> },
            { key: "contracted", header: "Contratado", align: "num", render: (r) => formatMoney(r.s.contractedAmount) },
            { key: "costs", header: "Costos", align: "num", render: (r) => formatMoney(r.s.recognizedCosts) },
            { key: "profit", header: "Utilidad", align: "num", render: (r) => <strong style={{ color: Number(r.s.projectedProfit) < 0 ? "var(--red-600)" : undefined }}>{formatMoney(r.s.projectedProfit)}</strong> },
            { key: "margin", header: "Margen", align: "num", render: (r) => formatPercent(r.s.projectedMarginPercent) },
            { key: "meters", header: "Metros", align: "num", render: (r) => formatMeters(r.s.metersDrilled) },
            { key: "cpm", header: "Costo/m", align: "num", render: (r) => formatMoney(r.s.costPerDrilledMeter) },
            { key: "outstanding", header: "Por cobrar", align: "num", render: (r) => formatMoney(r.s.receivablesOutstanding) }
          ]} />
      </Card>
    </div>
  );
}
