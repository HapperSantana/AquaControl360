import { useSearchParams } from "react-router-dom";
import { Card, Loader, ErrorState, PageHeader, ProjectPicker, SelectProjectPrompt, StatusBadge, useSelectedProject, LinkButton } from "../../components/ui/index.js";
import { PROJECT_STATUS } from "../../lib/domain.js";
import { useProject } from "../../lib/queries.js";
import { WorkOrdersPanel } from "../../components/domain/WorkOrdersPanel.jsx";
import { DrillingLogsPanel, IncidentsPanel } from "../../components/domain/DrillingLogsPanel.jsx";

/** Estructura común: encabezado + selector de proyecto + contenido del proyecto. */
export function ProjectScopedPage({ title, description, children, hint }) {
  const [projectId, setProjectId] = useSelectedProject();
  const project = useProject(projectId);
  return (
    <div className="stack-lg">
      <PageHeader title={title} description={description} />
      <Card>
        <div className="row between" style={{ alignItems: "flex-end" }}>
          <ProjectPicker value={projectId} onChange={setProjectId} hint={hint} />
          {project.data && (
            <div className="row">
              <StatusBadge map={PROJECT_STATUS} value={project.data.status} />
              <LinkButton size="sm" to={`/proyectos/${project.data.id}`}>Abrir expediente</LinkButton>
            </div>
          )}
        </div>
      </Card>
      {!projectId ? <Card><SelectProjectPrompt /></Card>
        : project.isLoading ? <Loader />
        : project.isError ? <ErrorState error={project.error} onRetry={project.refetch} />
        : children(project.data)}
    </div>
  );
}

export function WorkOrdersPage() {
  return (
    <ProjectScopedPage title="Órdenes de trabajo" description="Programación y seguimiento de las órdenes de cada proyecto, con sus transiciones permitidas y acceso a las bitácoras.">
      {(project) => <WorkOrdersPanel projectId={project.id} />}
    </ProjectScopedPage>
  );
}

export function DrillingLogsPage() {
  const [params] = useSearchParams();
  return (
    <ProjectScopedPage title="Bitácoras de perforación" description="Registro diario de avance por pozo, turno y maquinaria con continuidad de profundidad."
      hint="Para registrar, el proyecto debe estar En ejecución.">
      {(project) => <DrillingLogsPanel key={project.id} project={project} initialWorkOrderId={params.get("workOrder")} />}
    </ProjectScopedPage>
  );
}

export function IncidentsPage() {
  return (
    <ProjectScopedPage title="Incidentes operativos" description="Interrupciones, fallas y eventos registrados sobre las bitácoras de perforación.">
      {(project) => <IncidentsPanel project={project} />}
    </ProjectScopedPage>
  );
}
