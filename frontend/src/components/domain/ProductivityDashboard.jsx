import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Clock, Droplet, Fuel, Gauge, Hourglass, Ruler, TrendingUp, Wallet, Receipt, CalendarDays } from "lucide-react";
import { operationsApi } from "../../api/services.js";
import { Alert, Card, DataTable, EmptyState, ErrorState, KpiCard, Loader } from "../ui/index.js";
import { BarChart, DonutChart, HBarChart, SERIES } from "../charts/Charts.jsx";
import { COST_CATEGORY_LABEL } from "../../lib/domain.js";
import { formatHours, formatLiters, formatMeters, formatMoney, formatNumber, formatShortDate, formatDate } from "../../lib/format.js";
import { qk } from "../../lib/queries.js";

const NOTE_TRANSLATIONS = {
  "Productivity is calculated using meters drilled divided by effective hours.": "La productividad se calcula como metros perforados entre horas efectivas.",
  "Downtime hours come from the drilling logs.": "Las horas de inactividad provienen de las bitácoras de perforación.",
  "Incident duration is reported separately and is not added to downtime hours to avoid double counting.": "La duración de los incidentes se reporta por separado y no se suma a la inactividad para evitar doble conteo.",
  "Recognized costs include all recognized project cost categories, not only fuel.": "Los costos reconocidos incluyen todas las categorías de costo del proyecto, no solo combustible.",
  "Fuel consumption is calculated from inventory ISSUE_OUT movements.": "El consumo de combustible se calcula a partir de las salidas de inventario (ISSUE_OUT)."
};

const perHour = (v) => (v == null ? "—" : `${formatNumber(v, 2)} m/h`);

/** Dashboard de productividad operativa de un proyecto. */
export function ProductivityDashboard({ projectId }) {
  const query = useQuery({ queryKey: [...qk.operations(projectId), "productivity"], queryFn: () => operationsApi.productivity(projectId) });
  if (query.isLoading) return <Loader label="Calculando productividad…" />;
  if (query.isError) return <ErrorState error={query.error} onRetry={query.refetch} />;
  const { summary: s, byDay, byWell, byMachinery, fuelByMachinery, costsByCategory, metricNotes } = query.data;

  if (!s.drillingLogsCount) {
    return <EmptyState icon={Ruler} title="Sin bitácoras de perforación" description="La productividad se calcula a partir de las bitácoras registradas. Registra la primera jornada para ver los indicadores." />;
  }

  const fuelTotal = Number(s.fuelLitersConsumed);
  const meters = Number(s.metersDrilled);

  return (
    <div className="stack-lg">
      <Alert tone="info">El endpoint de productividad entrega el acumulado del proyecto y no admite filtros por pozo ni por fechas. El desglose por pozo, jornada y maquinaria proviene de la misma respuesta.</Alert>

      <section className="kpi-grid" aria-label="Indicadores de productividad">
        <KpiCard label="Metros perforados" value={formatMeters(s.metersDrilled)} hint={`${s.drillingLogsCount} bitácora(s) · ${s.drillingDays} día(s)`} icon={Ruler} tone="water" />
        <KpiCard label="Horas efectivas" value={formatHours(s.effectiveHours)} icon={Clock} tone="success" />
        <KpiCard label="Horas de inactividad" value={formatHours(s.downtimeHours)} icon={Hourglass} tone="warning" />
        <KpiCard label="Metros por hora efectiva" value={perHour(s.metersPerEffectiveHour)} icon={Gauge} tone="water" />
        <KpiCard label="Metros promedio por día" value={s.averageMetersPerDay == null ? "—" : formatMeters(s.averageMetersPerDay)} icon={CalendarDays} tone="info" />
        <KpiCard label="Litros consumidos" value={formatLiters(s.fuelLitersConsumed)} icon={Fuel} tone="navy" />
        <KpiCard label="Litros por metro" value={s.fuelLitersPerMeter == null ? "—" : `${formatNumber(s.fuelLitersPerMeter)} L/m`} icon={Droplet} tone="navy" />
        <KpiCard label="Costo de combustible" value={formatMoney(s.fuelCost)} icon={Wallet} tone="warning" />
        <KpiCard label="Costos reconocidos" value={formatMoney(s.recognizedCosts)} hint="Todas las categorías" icon={Receipt} tone="warning" />
        <KpiCard label="Costo por metro" value={formatMoney(s.costPerDrilledMeter)} icon={TrendingUp} tone="danger" />
        <KpiCard label="Incidentes" value={s.incidentCount} hint={`Duración: ${formatHours(s.incidentDurationHours)}`} icon={AlertTriangle} tone={s.incidentCount ? "danger" : "success"} />
      </section>

      <div className="grid grid-2">
        <Card title="Metros perforados por día">
          <BarChart data={byDay} xKey="logDate" labelFormatter={formatShortDate} formatValue={(v) => formatMeters(v)} series={[{ key: "metersDrilled", name: "Metros perforados", color: SERIES[2] }]} />
        </Card>
        <Card title="Horas efectivas e inactividad por día" subtitle="Horas por jornada (barras apiladas)">
          <BarChart data={byDay} xKey="logDate" labelFormatter={formatShortDate} formatValue={(v) => formatHours(v)} stacked
            series={[{ key: "effectiveHours", name: "Horas efectivas", color: SERIES[0] }, { key: "downtimeHours", name: "Inactividad", color: SERIES[1] }]} />
        </Card>
        <Card title="Productividad por maquinaria" subtitle="Metros por hora efectiva">
          <HBarChart data={byMachinery.filter((m) => m.metersPerEffectiveHour != null).map((m) => ({ ...m, label: m.assetCode || m.machineryName }))}
            labelKey="label" valueKey="metersPerEffectiveHour" name="m/h efectiva" formatValue={(v) => `${formatNumber(v)} m/h`} />
        </Card>
        <Card title="Distribución de costos por categoría">
          <DonutChart data={costsByCategory.map((c) => ({ name: COST_CATEGORY_LABEL[c.categoryCode] || c.categoryName, value: c.amount }))} formatValue={(v) => formatMoney(v)} />
        </Card>
      </div>

      <Card title="Combustible frente a avance" subtitle="Indicadores comparativos (unidades distintas: no se grafican en un mismo eje)">
        <div className="grid grid-2">
          <div className="stack" style={{ gap: 10 }}>
            <div className="row between"><span className="row" style={{ gap: 6 }}><Fuel size={15} /> Litros consumidos</span><strong className="tabular">{formatLiters(fuelTotal)}</strong></div>
            <div className="row between"><span className="row" style={{ gap: 6 }}><Ruler size={15} /> Metros perforados</span><strong className="tabular">{formatMeters(meters)}</strong></div>
            <div className="kpi tone-navy" style={{ marginTop: 6 }}>
              <span className="kpi-label">Rendimiento de combustible</span>
              <span className="kpi-value">{s.fuelLitersPerMeter == null ? "—" : `${formatNumber(s.fuelLitersPerMeter)} L por metro`}</span>
            </div>
          </div>
          <DataTable rows={fuelByMachinery} rowKey={(r, i) => `${r.machineryId ?? "none"}-${i}`}
            empty={<EmptyState title="Sin cargas de combustible" />}
            columns={[
              { key: "machine", header: "Maquinaria", render: (r) => r.machineryName ? <div><div>{r.machineryName}</div><div className="cell-sub mono">{r.assetCode}</div></div> : <span className="muted">Sin maquinaria</span> },
              { key: "litersConsumed", header: "Litros", align: "num", render: (r) => formatLiters(r.litersConsumed) },
              { key: "fuelCost", header: "Costo", align: "num", render: (r) => formatMoney(r.fuelCost) }
            ]} />
        </div>
      </Card>

      <div className="grid grid-2">
        <Card title="Productividad por pozo" flush>
          <DataTable rows={byWell} rowKey="wellId" columns={[
            { key: "wellCode", header: "Pozo", render: (w) => <div><div className="cell-title">{w.wellCode}</div><div className="cell-sub">{w.wellName || ""}</div></div> },
            { key: "drillingLogsCount", header: "Bitácoras", align: "num" },
            { key: "metersDrilled", header: "Metros", align: "num", render: (w) => formatMeters(w.metersDrilled) },
            { key: "effectiveHours", header: "Horas ef.", align: "num", render: (w) => formatHours(w.effectiveHours) },
            { key: "downtimeHours", header: "Inactividad", align: "num", render: (w) => formatHours(w.downtimeHours) },
            { key: "metersPerEffectiveHour", header: "m/h", align: "num", render: (w) => perHour(w.metersPerEffectiveHour) }
          ]} />
        </Card>
        <Card title="Rendimiento por maquinaria" flush>
          <DataTable rows={byMachinery} rowKey="machineryId" columns={[
            { key: "machine", header: "Maquinaria", render: (m) => <div><div className="cell-title">{m.machineryName}</div><div className="cell-sub mono">{m.assetCode}</div></div> },
            { key: "drillingLogsCount", header: "Bitácoras", align: "num" },
            { key: "metersDrilled", header: "Metros", align: "num", render: (m) => formatMeters(m.metersDrilled) },
            { key: "effectiveHours", header: "Horas ef.", align: "num", render: (m) => formatHours(m.effectiveHours) },
            { key: "metersPerEffectiveHour", header: "m/h", align: "num", render: (m) => perHour(m.metersPerEffectiveHour) }
          ]} />
        </Card>
      </div>

      <Card title="Detalle por jornada" flush>
        <DataTable rows={byDay} rowKey="logDate" columns={[
          { key: "logDate", header: "Fecha", render: (d) => formatDate(d.logDate) },
          { key: "drillingLogsCount", header: "Bitácoras", align: "num" },
          { key: "metersDrilled", header: "Metros", align: "num", render: (d) => formatMeters(d.metersDrilled) },
          { key: "effectiveHours", header: "Horas efectivas", align: "num", render: (d) => formatHours(d.effectiveHours) },
          { key: "downtimeHours", header: "Inactividad", align: "num", render: (d) => formatHours(d.downtimeHours) },
          { key: "metersPerEffectiveHour", header: "m/h", align: "num", render: (d) => perHour(d.metersPerEffectiveHour) }
        ]} />
      </Card>

      {metricNotes?.length > 0 && (
        <Card title="Notas metodológicas">
          <ul className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
            {metricNotes.map((note) => <li key={note}>{NOTE_TRANSLATIONS[note] || note}</li>)}
          </ul>
        </Card>
      )}
    </div>
  );
}
