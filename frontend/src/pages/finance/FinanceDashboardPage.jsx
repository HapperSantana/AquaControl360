import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownCircle, ArrowUpCircle, Banknote, HandCoins, Receipt, Wallet } from "lucide-react";
import { financeApi } from "../../api/services.js";
import { Alert, Card, KpiCard, PageHeader, QueryState } from "../../components/ui/index.js";
import { BarChart } from "../../components/charts/Charts.jsx";
import { formatMoney } from "../../lib/format.js";
import { qk } from "../../lib/queries.js";

export function DateRange({ value, onChange }) {
  return (
    <div className="row" style={{ alignItems: "flex-end" }}>
      <div className="field"><label htmlFor="dr-from">Desde</label><input id="dr-from" type="date" className="input" value={value.fromDate} onChange={(e) => onChange({ ...value, fromDate: e.target.value })} /></div>
      <div className="field"><label htmlFor="dr-to">Hasta</label><input id="dr-to" type="date" className="input" value={value.toDate} min={value.fromDate || undefined} onChange={(e) => onChange({ ...value, toDate: e.target.value })} /></div>
      {(value.fromDate || value.toDate) && <button className="btn btn-ghost btn-sm" onClick={() => onChange({ fromDate: "", toDate: "" })}>Limpiar</button>}
    </div>
  );
}

export default function FinanceDashboardPage() {
  const navigate = useNavigate();
  const [range, setRange] = useState({ fromDate: "", toDate: "" });
  const query = useQuery({ queryKey: [...qk.finance, "dashboard", range], queryFn: () => financeApi.dashboard({ fromDate: range.fromDate || undefined, toDate: range.toDate || undefined }) });
  return (
    <div className="stack-lg">
      <PageHeader title="Resumen financiero" description="Costos reconocidos, cuentas por cobrar y por pagar, y flujo de efectivo de la empresa." actions={<DateRange value={range} onChange={setRange} />} />
      <Alert tone="info">Los <strong>costos reconocidos</strong> reflejan el consumo económico de los proyectos; las <strong>entradas y salidas</strong> reflejan movimientos reales de efectivo. Son indicadores distintos y no deben sumarse ni compararse directamente.</Alert>
      <QueryState query={query}>
        {({ kpis }) => (
          <div className="stack-lg">
            <section className="stack">
              <h2>Rentabilidad operativa</h2>
              <div className="kpi-grid">
                <KpiCard label="Costos reconocidos" value={formatMoney(kpis.recognizedCosts)} hint="Partidas con fecha de costo en el periodo" icon={Receipt} tone="warning" onClick={() => navigate("/finanzas/costos")} />
              </div>
            </section>
            <section className="stack">
              <h2>Cuentas por cobrar y por pagar</h2>
              <div className="kpi-grid">
                <KpiCard label="Por cobrar (saldo abierto)" value={formatMoney(kpis.openReceivables)} hint={`${kpis.receivables} cuenta(s) emitidas en el periodo`} icon={HandCoins} tone="info" onClick={() => navigate("/finanzas/cuentas-por-cobrar")} />
                <KpiCard label="Por cobrar vencido" value={formatMoney(kpis.overdueReceivables)} hint="Todas las fechas" tone={Number(kpis.overdueReceivables) > 0 ? "danger" : "success"} />
                <KpiCard label="Por pagar (saldo abierto)" value={formatMoney(kpis.openPayables)} hint={`${kpis.payableInvoices} factura(s)`} icon={Wallet} tone="warning" onClick={() => navigate("/finanzas/cuentas-por-pagar")} />
                <KpiCard label="Por pagar vencido" value={formatMoney(kpis.overduePayables)} hint="Todas las fechas" tone={Number(kpis.overduePayables) > 0 ? "danger" : "success"} />
              </div>
            </section>
            <section className="stack">
              <h2>Flujo de efectivo</h2>
              <div className="kpi-grid">
                <KpiCard label="Entradas (cobros)" value={formatMoney(kpis.customerCollections)} icon={ArrowDownCircle} tone="success" onClick={() => navigate("/finanzas/cobros")} />
                <KpiCard label="Pagos a proveedores" value={formatMoney(kpis.supplierPayments)} icon={ArrowUpCircle} tone="warning" />
                <KpiCard label="Pagos de gastos" value={formatMoney(kpis.manualExpensePayments)} icon={ArrowUpCircle} tone="warning" />
                <KpiCard label="Pagos de nómina" value={formatMoney(kpis.payrollPayments)} icon={ArrowUpCircle} tone="warning" />
                <KpiCard label="Total salidas" value={formatMoney(kpis.cashOut)} tone="danger" />
                <KpiCard label="Flujo neto" value={formatMoney(kpis.netCashFlow)} icon={Banknote} tone={Number(kpis.netCashFlow) < 0 ? "danger" : "success"} onClick={() => navigate("/finanzas/flujo-de-efectivo")} />
              </div>
            </section>
            <Card title="Composición del flujo de efectivo" subtitle="Entradas frente a cada tipo de salida en el periodo">
              <BarChart
                data={[
                  { concept: "Cobros", amount: kpis.customerCollections },
                  { concept: "Proveedores", amount: kpis.supplierPayments },
                  { concept: "Gastos", amount: kpis.manualExpensePayments },
                  { concept: "Nómina", amount: kpis.payrollPayments }
                ]}
                xKey="concept" formatValue={(v) => formatMoney(v)} series={[{ key: "amount", name: "Importe" }]} height={240} />
            </Card>
          </div>
        )}
      </QueryState>
    </div>
  );
}
