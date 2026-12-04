import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { quotationsApi } from "../../api/services.js";
import { Can } from "../../auth/AuthContext.jsx";
import { Card, DataTable, EmptyState, LinkButton, PageHeader, Pagination, StatusBadge, TestDataBadge } from "../../components/ui/index.js";
import { QUOTATION_STATUS, optionsFrom } from "../../lib/domain.js";
import { formatDate, formatMoney, isTestRecord } from "../../lib/format.js";
import { qk } from "../../lib/queries.js";
import { useDebounced } from "../../lib/hooks.js";

export default function QuotationsPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const search = useDebounced(q);
  useEffect(() => setPage(1), [search, status]);

  const query = useQuery({
    queryKey: [...qk.quotations, "list", { search, status, page }],
    queryFn: () => quotationsApi.list({ q: search || undefined, status, page, pageSize: 20 }),
    placeholderData: keepPreviousData
  });

  return (
    <div className="stack-lg">
      <PageHeader
        title="Cotizaciones"
        description="Flujo comercial: Cliente → Servicios → Cotización → Envío → Aceptación → Proyecto."
        actions={<Can permission="quotations.create"><LinkButton variant="primary" icon={Plus} to="/comercial/cotizaciones/nueva">Nueva cotización</LinkButton></Can>}
      />
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="q-q">Buscar</label><input id="q-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Folio o cliente" /></div>
          <div className="field"><label htmlFor="q-s">Estado</label>
            <select id="q-s" className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="ALL">Todos</option>
              {optionsFrom(QUOTATION_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={query.data?.quotations}
          onRowClick={(row) => navigate(`/comercial/cotizaciones/${row.id}`)}
          empty={<EmptyState title="Sin cotizaciones" description="Crea una cotización a partir del catálogo de servicios." />}
          columns={[
            { key: "quotationNumber", header: "Folio", render: (r) => <span className="mono cell-title">{r.quotationNumber}</span> },
            { key: "customerName", header: "Cliente", render: (r) => <div className="row"><span>{r.customerName}</span><TestDataBadge show={isTestRecord(r.customerName)} /></div> },
            { key: "issueDate", header: "Emisión", render: (r) => formatDate(r.issueDate) },
            { key: "validUntil", header: "Vigencia", render: (r) => formatDate(r.validUntil) },
            { key: "status", header: "Estado", render: (r) => <StatusBadge map={QUOTATION_STATUS} value={r.status} /> },
            { key: "preparedByName", header: "Elaboró" },
            { key: "totalAmount", header: "Total", align: "num", render: (r) => <strong>{formatMoney(r.totalAmount)}</strong> }
          ]} />
        <Pagination pagination={query.data?.pagination} onPage={setPage} />
      </Card>
    </div>
  );
}
