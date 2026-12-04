import { Card } from "../../components/ui/index.js";
import { ProjectScopedPage } from "../operations/OperationsPages.jsx";
import { ConsumptionsPanel, FluidApplicationForm, FuelIssueForm } from "../../components/domain/ConsumptionForms.jsx";

export function FuelPage() {
  return (
    <ProjectScopedPage title="Combustible" description="Entrega de combustible a maquinaria asignada. Genera la salida de inventario y reconoce el costo en el proyecto.">
      {(project) => (
        <div className="stack-lg">
          <Card title="Registrar carga de combustible" subtitle={`${project.projectCode} · ${project.name}`}><FuelIssueForm key={project.id} projectId={project.id} /></Card>
          <ConsumptionsPanel projectId={project.id} />
        </div>
      )}
    </ProjectScopedPage>
  );
}

export function FluidsPage() {
  return (
    <ProjectScopedPage title="Fluidos de perforación" description="Aplicación de fluidos a un pozo. Genera la salida de inventario y reconoce el costo en el proyecto.">
      {(project) => (
        <div className="stack-lg">
          <Card title="Registrar aplicación de fluido" subtitle={`${project.projectCode} · ${project.name}`}><FluidApplicationForm key={project.id} projectId={project.id} /></Card>
          <ConsumptionsPanel projectId={project.id} />
        </div>
      )}
    </ProjectScopedPage>
  );
}
