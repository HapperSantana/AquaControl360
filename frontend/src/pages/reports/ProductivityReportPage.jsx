import { ProjectScopedPage } from "../operations/OperationsPages.jsx";
import { ProductivityDashboard } from "../../components/domain/ProductivityDashboard.jsx";

export default function ProductivityReportPage() {
  return (
    <ProjectScopedPage title="Productividad operativa" description="Metros perforados, horas efectivas, inactividad, combustible y costo por metro de cada proyecto.">
      {(project) => <ProductivityDashboard key={project.id} projectId={project.id} />}
    </ProjectScopedPage>
  );
}
