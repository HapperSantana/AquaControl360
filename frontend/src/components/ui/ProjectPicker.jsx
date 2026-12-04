import { useSearchParams } from "react-router-dom";
import { FolderSearch } from "lucide-react";
import { useProjectOptions } from "../../lib/queries.js";
import { PROJECT_STATUS, statusMeta } from "../../lib/domain.js";
import { EmptyState } from "./core.jsx";

/** Proyecto seleccionado, persistido en la URL (?project=ID) para poder compartir el enlace. */
export function useSelectedProject() {
  const [params, setParams] = useSearchParams();
  const projectId = params.get("project") || "";
  const setProjectId = (id) => {
    const next = new URLSearchParams(params);
    if (id) next.set("project", id); else next.delete("project");
    setParams(next, { replace: true });
  };
  return [projectId, setProjectId];
}

export function ProjectPicker({ value, onChange, status, label = "Proyecto", hint }) {
  const projects = useProjectOptions(status);
  return (
    <div className="field" style={{ minWidth: 280, flex: 1, maxWidth: 520 }}>
      <label htmlFor="project-picker">{label}</label>
      <select id="project-picker" className="select" value={value} onChange={(event) => onChange(event.target.value)} disabled={projects.isLoading}>
        <option value="">{projects.isLoading ? "Cargando proyectos…" : "Selecciona un proyecto…"}</option>
        {(projects.data || []).map((project) => (
          <option key={project.id} value={project.id}>
            {project.projectCode} · {project.name} — {statusMeta(PROJECT_STATUS, project.status).label}
          </option>
        ))}
      </select>
      {projects.isError ? <span className="error">{projects.error.message}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function SelectProjectPrompt({ description }) {
  return (
    <EmptyState
      icon={FolderSearch}
      title="Selecciona un proyecto"
      description={description || "La API organiza esta información por proyecto. Elige un proyecto para consultar sus registros."}
    />
  );
}
