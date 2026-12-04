import { useQueries } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { projectsApi } from "../../api/services.js";
import { Alert, Card, DataTable, EmptyState, PageHeader, StatusBadge, TestDataBadge } from "../../components/ui/index.js";
import { CONTRACT_STATUS } from "../../lib/domain.js";
import { formatDate, formatMoney, isTestRecord } from "../../lib/format.js";
import { qk, useProjectOptions } from "../../lib/queries.js";

/**
 * El backend no expone un listado de contratos; cada contrato viene en el
 * detalle del proyecto (GET /projects/:id). Se consolida a partir de ahí.
 */
export default function ContractsPage() {
  const navigate = useNavigate();
  const projects = useProjectOptions();
  const details = useQueries({
    queries: (projects.data || []).map((p) => ({ queryKey: qk.project(p.id), queryFn: () => projectsApi.get(p.id), select: (d) => d.project }))
  });
  const loading = projects.isLoading || details.some((q) => q.isLoading);
  const rows = details.flatMap((q) => (q.data ? q.data.contracts.map((c) => ({ ...c, project: q.data })) : []));
  return (
    <div className="stack-lg">
      <PageHeader title="Contratos" description="Contratos generados al convertir cotizaciones aceptadas en proyectos." />
      <Alert tone="info">La API actual permite consultar contratos, pero no registrar firma, cambiar su estado ni adjuntar documentos. Esas acciones quedan pendientes de soporte en el backend.</Alert>
      <Card flush>
        <DataTable loading={loading} error={projects.error} rows={rows} onRowClick={(c) => navigate(`/proyectos/${c.projectId}?tab=contracts`)}
          empty={<EmptyState title="Sin contratos" />}
          columns={[
            { key: "contractNumber", header: "Número", render: (c) => <span className="mono cell-title">{c.contractNumber}</span> },
            { key: "project", header: "Proyecto", render: (c) => <div><div>{c.project.projectCode} · {c.project.name}</div><div className="cell-sub row">{c.project.customerName}<TestDataBadge show={isTestRecord(c.project.customerName)} /></div></div> },
            { key: "contractAmount", header: "Importe", align: "num", render: (c) => <strong>{formatMoney(c.contractAmount)}</strong> },
            { key: "signedDate", header: "Firma", render: (c) => formatDate(c.signedDate) },
            { key: "status", header: "Estado", render: (c) => <StatusBadge map={CONTRACT_STATUS} value={c.status} /> },
            { key: "document", header: "Documento", render: (c) => (c.documentPath ? "Adjunto" : <span className="muted">—</span>) }
          ]} />
      </Card>
    </div>
  );
}
