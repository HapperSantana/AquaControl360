import { ProjectScopedPage } from "../operations/OperationsPages.jsx";
import { BudgetsPanel, CostsPanel } from "../../components/domain/ProjectFinancePanels.jsx";

export function ProjectCostsPage() {
  return (
    <ProjectScopedPage title="Costos por proyecto" description="Combustible, fluidos, mano de obra, maquinaria, proveedores y gastos adicionales reconocidos en cada proyecto.">
      {(project) => <CostsPanel key={project.id} projectId={project.id} />}
    </ProjectScopedPage>
  );
}

export function BudgetsPage() {
  return (
    <ProjectScopedPage title="Presupuestos" description="Versiones de presupuesto por proyecto y su variación contra los costos reconocidos.">
      {(project) => <BudgetsPanel key={project.id} projectId={project.id} />}
    </ProjectScopedPage>
  );
}
