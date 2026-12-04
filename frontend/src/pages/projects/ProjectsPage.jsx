import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { MapPin, Plus } from "lucide-react";
import { projectsApi } from "../../api/services.js";
import { Can } from "../../auth/AuthContext.jsx";
import { Button, Card, DataTable, EmptyState, PageHeader, Pagination, StatusBadge, TestDataBadge } from "../../components/ui/index.js";
import { PROJECT_STATUS, optionsFrom } from "../../lib/domain.js";
import { formatDate, formatMeters, formatMoney, isTestRecord } from "../../lib/format.js";
import { qk, useCustomerOptions } from "../../lib/queries.js";
import { useDebounced } from "../../lib/hooks.js";
import { ProjectFormModal } from "./ProjectForm.jsx";

export default function ProjectsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");
  const status = params.get("status") || "ALL";
  const customerId = params.get("customer") || "";
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const search = useDebounced(q);
  const customers = useCustomerOptions();

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value && value !== "ALL") next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };
  useEffect(() => setPage(1), [search, status, customerId]);

  const query = useQuery({
    queryKey: [...qk.projects, "list", { search, status, customerId, page }],
    queryFn: () => projectsApi.list({ q: search || undefined, status, customerId: customerId || undefined, page, pageSize: 20 }),
    placeholderData: keepPreviousData
  });

  return (
    <div className="stack-lg">
      <PageHeader title="Proyectos y pozos" description="Expedientes centrales de cada obra: pozos, órdenes de trabajo, recursos, bitácoras, costos y finanzas."
        actions={<Can permission="projects.create"><Button icon={Plus} onClick={() => setCreating(true)}>Nuevo proyecto</Button></Can>} />
      <Card flush>
        <div className="toolbar">
          <div className="field grow"><label htmlFor="pr-q">Buscar</label><input id="pr-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, nombre, cliente o municipio" /></div>
          <div className="field"><label htmlFor="pr-s">Estado</label>
            <select id="pr-s" className="select" value={status} onChange={(e) => setParam("status", e.target.value)}>
              <option value="ALL">Todos</option>
              {optionsFrom(PROJECT_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="pr-c">Cliente</label>
            <select id="pr-c" className="select" value={customerId} onChange={(e) => setParam("customer", e.target.value)}>
              <option value="">Todos</option>
              {(customers.data || []).map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </div>
        </div>
        <DataTable loading={query.isLoading} error={query.error} onRetry={query.refetch} rows={query.data?.projects}
          onRowClick={(p) => navigate(`/proyectos/${p.id}`)}
          empty={<EmptyState title="Sin proyectos" description="Convierte una cotización aceptada o registra un proyecto directo." />}
          columns={[
            { key: "projectCode", header: "Código", render: (p) => <span className="mono cell-title">{p.projectCode}</span> },
            { key: "name", header: "Proyecto", render: (p) => (
              <div>
                <div className="cell-title">{p.name}</div>
                <div className="cell-sub row" style={{ gap: 4 }}>{p.customerName}{(p.municipality || p.state) && <><MapPin size={11} />{[p.municipality, p.state].filter(Boolean).join(", ")}</>}</div>
              </div>
            ) },
            { key: "status", header: "Estado", render: (p) => <div className="row"><StatusBadge map={PROJECT_STATUS} value={p.status} /><TestDataBadge show={isTestRecord(p.customerName, p.name)} /></div> },
            { key: "dates", header: "Inicio / término plan.", render: (p) => <span className="nowrap">{formatDate(p.plannedStartDate)} – {formatDate(p.plannedEndDate)}</span> },
            { key: "target", header: "Prof. objetivo", align: "num", render: (p) => formatMeters(p.targetDepthM) },
            { key: "counts", header: "Pozos / OT", align: "num", render: (p) => `${p.wellsCount} / ${p.workOrdersCount}` },
            { key: "amount", header: "Importe contratado", align: "num", render: (p) => <strong>{formatMoney(p.contractedAmount)}</strong> }
          ]} />
        <Pagination pagination={query.data?.pagination} onPage={setPage} />
      </Card>
      {creating && <ProjectFormModal onClose={() => setCreating(false)} onSaved={(d) => navigate(`/proyectos/${d.projectId}`)} />}
    </div>
  );
}
