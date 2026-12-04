import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { inventoryApi } from "../../api/services.js";
import { Badge, Card, DataTable, EmptyState, KpiCard, PageHeader, QueryState } from "../../components/ui/index.js";
import { MOVEMENT_TYPES } from "../../lib/domain.js";
import { formatDateTime, formatMoney, formatQuantity } from "../../lib/format.js";
import { qk } from "../../lib/queries.js";

export default function ProductKardexPage() {
  const { id } = useParams();
  const query = useQuery({ queryKey: [...qk.inventory, "movements", id], queryFn: () => inventoryApi.movements(id) });
  return (
    <QueryState query={query}>
      {({ product, movements }) => {
        const ins = movements.filter((m) => MOVEMENT_TYPES[m.movementType]?.dir === 1).reduce((s, m) => s + Number(m.quantity), 0);
        const outs = movements.filter((m) => MOVEMENT_TYPES[m.movementType]?.dir === -1).reduce((s, m) => s + Number(m.quantity), 0);
        const unit = product.unit_of_measure;
        return (
          <div className="stack-lg">
            <PageHeader breadcrumbs={[{ label: "Inventario", to: "/inventario/productos" }, { label: product.sku }]} title={product.name} description={`Kardex de movimientos · ${product.sku} · últimos 500 movimientos`} />
            <div className="kpi-grid">
              <KpiCard label="Entradas" value={formatQuantity(ins, unit)} tone="success" />
              <KpiCard label="Salidas" value={formatQuantity(outs, unit)} tone="warning" />
              <KpiCard label="Saldo de los movimientos listados" value={formatQuantity(ins - outs, unit)} tone="water" />
            </div>
            <Card title="Historial de movimientos" flush>
              <DataTable rows={movements} empty={<EmptyState title="Sin movimientos" />}
                columns={[
                  { key: "movementAt", header: "Fecha", render: (m) => formatDateTime(m.movementAt) },
                  { key: "movementType", header: "Tipo", render: (m) => <Badge tone={MOVEMENT_TYPES[m.movementType]?.dir === 1 ? "success" : "warning"}>{MOVEMENT_TYPES[m.movementType]?.label || m.movementType}</Badge> },
                  { key: "quantity", header: "Cantidad", align: "num", render: (m) => `${MOVEMENT_TYPES[m.movementType]?.dir === -1 ? "−" : "+"}${formatQuantity(m.quantity, m.unitOfMeasure)}` },
                  { key: "unitCost", header: "Costo unit.", align: "num", render: (m) => formatMoney(m.unitCost) },
                  { key: "totalCost", header: "Importe", align: "num", render: (m) => formatMoney(m.totalCost) },
                  { key: "ref", header: "Referencia", render: (m) => <div><div>{m.reference || "—"}</div>{m.notes && <div className="cell-sub" style={{ maxWidth: 320 }}>{m.notes}</div>}</div> },
                  { key: "dest", header: "Destino", render: (m) => (m.projectId ? <span className="small">Proyecto #{m.projectId}{m.wellId ? ` · pozo #${m.wellId}` : ""}{m.machineryId ? ` · maq. #${m.machineryId}` : ""}</span> : m.storageLocation || "—") },
                  { key: "createdBy", header: "Registró" }
                ]} />
            </Card>
          </div>
        );
      }}
    </QueryState>
  );
}
