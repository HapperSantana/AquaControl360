import { useQueries } from "@tanstack/react-query";
import { operationsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useProjectOptions } from "../../lib/queries.js";

/**
 * El backend expone asignaciones solo por proyecto. Para conocer la
 * asignación vigente y el historial de un recurso se consolidan las
 * asignaciones de todos los proyectos visibles (máx. 100 por la paginación).
 */
export function useAllAssignments() {
  const { can } = useAuth();
  const projects = useProjectOptions();
  const list = projects.data || [];
  const queries = useQueries({
    queries: list.map((p) => ({
      queryKey: ["operations", String(p.id), "assignments"],
      queryFn: () => operationsApi.assignments(p.id),
      enabled: can("operations.read")
    }))
  });
  const machinery = [];
  const employees = [];
  queries.forEach((q, index) => {
    const project = list[index];
    (q.data?.machineryAssignments || []).forEach((a) => machinery.push({ ...a, project }));
    (q.data?.employeeAssignments || []).forEach((a) => employees.push({ ...a, project }));
  });
  return { machinery, employees, loading: projects.isLoading || queries.some((q) => q.isLoading), projectsCount: list.length };
}
