import { Bar, BarChart as RBarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { EmptyState } from "../ui/core.jsx";
import { BarChart3 } from "lucide-react";

/** Paleta categórica validada (orden fijo; nunca se recicla). */
export const SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];
const AXIS = { fontSize: 11, fill: "#5b6879" };
const GRID = "#e8edf3";

function ChartTooltip({ active, payload, label, formatValue, labelFormatter }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <strong>{labelFormatter ? labelFormatter(label) : label}</strong>
      {payload.map((item) => (
        <div key={item.dataKey} className="row" style={{ gap: 6 }}>
          <i style={{ width: 8, height: 8, borderRadius: 2, background: item.color || item.payload?.fill, display: "inline-block" }} />
          <span>{item.name}:</span>
          <span className="tabular" style={{ fontWeight: 600 }}>{formatValue ? formatValue(item.value, item.dataKey) : item.value}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Barras verticales. series: [{ key, name }]. Un solo eje Y: todas las series
 * deben compartir unidad. Con >1 serie se muestra leyenda.
 */
export function BarChart({ data, xKey, series, formatValue, formatAxis, labelFormatter, height = 280, stacked, emptyText = "No hay datos suficientes para graficar." }) {
  if (!data?.length) return <EmptyState icon={BarChart3} title="Sin datos" description={emptyText} />;
  return (
    <div className="chart-box" style={{ height }}>
      <ResponsiveContainer>
        <RBarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="28%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} tickFormatter={labelFormatter} interval="preserveStartEnd" />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={formatAxis || formatValue} />
          <Tooltip cursor={{ fill: "rgba(31,111,235,0.06)" }} content={<ChartTooltip formatValue={formatValue} labelFormatter={labelFormatter} />} />
          {series.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: "#3d4a5c" }} />}
          {series.map((item, index) => (
            <Bar isAnimationActive={false} key={item.key} dataKey={item.key} name={item.name} fill={item.color || SERIES[index]} radius={stacked ? 0 : [4, 4, 0, 0]} maxBarSize={44} stackId={stacked ? "s" : undefined} stroke="#fff" strokeWidth={stacked ? 2 : 0} />
          ))}
        </RBarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Barras horizontales para comparar categorías con nombres largos. */
export function HBarChart({ data, labelKey, valueKey, name, formatValue, height, color = SERIES[0] }) {
  if (!data?.length) return <EmptyState icon={BarChart3} title="Sin datos" description="No hay datos suficientes para graficar." />;
  const h = height || Math.max(140, data.length * 44 + 40);
  return (
    <div className="chart-box" style={{ height: h }}>
      <ResponsiveContainer>
        <RBarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} horizontal={false} />
          <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={formatValue} />
          <YAxis type="category" dataKey={labelKey} tick={AXIS} tickLine={false} axisLine={false} width={140} />
          <Tooltip cursor={{ fill: "rgba(31,111,235,0.06)" }} content={<ChartTooltip formatValue={formatValue} />} />
          <Bar isAnimationActive={false} dataKey={valueKey} name={name} fill={color} radius={[0, 4, 4, 0]} maxBarSize={26} />
        </RBarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Dona con leyenda y porcentajes. data: [{ name, value }]. */
export function DonutChart({ data, formatValue, height = 240 }) {
  const items = (data || []).filter((item) => Number(item.value) > 0);
  if (!items.length) return <EmptyState icon={BarChart3} title="Sin datos" description="No hay importes registrados para distribuir." />;
  const total = items.reduce((sum, item) => sum + Number(item.value), 0);
  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      <div className="chart-box" style={{ height }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie isAnimationActive={false} data={items} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="88%" paddingAngle={items.length > 1 ? 1.5 : 0} stroke="#fff" strokeWidth={2}>
              {items.map((item, index) => <Cell key={item.name} fill={SERIES[index % SERIES.length]} />)}
            </Pie>
            <Tooltip content={<ChartTooltip formatValue={formatValue} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="legend" style={{ flexDirection: "column", gap: 6 }}>
        {items.map((item, index) => (
          <div key={item.name} className="row between" style={{ gap: 12 }}>
            <span><i style={{ background: SERIES[index % SERIES.length] }} />{item.name}</span>
            <span className="tabular"><strong>{formatValue ? formatValue(item.value) : item.value}</strong> <span className="muted">({((Number(item.value) / total) * 100).toFixed(1)} %)</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}
