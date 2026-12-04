import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
import { Plus } from "lucide-react";
import { projectsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Button, Card, DataTable, EmptyState, FormError, Modal, NumberField, Progress, StatusBadge, TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../ui/index.js";
import { WELL_STATUS } from "../../lib/domain.js";
import { formatMeters, formatNumber } from "../../lib/format.js";
import { qk, useProjectWells } from "../../lib/queries.js";

/** Indicador visual de profundidad real vs objetivo (solo si existe objetivo). */
export function DepthGauge({ actual, planned }) {
  const real = Number(actual || 0);
  const target = planned != null ? Number(planned) : null;
  if (!target) {
    return (
      <div className="stack" style={{ gap: 4 }}>
        <span className="kpi-value">{formatMeters(real)}</span>
        <span className="muted small">Sin profundidad objetivo registrada.</span>
      </div>
    );
  }
  const scale = Math.max(target, real);
  const percent = (real / target) * 100;
  return (
    <div className="depth-gauge">
      <div className="depth-column" aria-hidden="true">
        <div className="fill" style={{ height: `${(real / scale) * 100}%` }} />
        <div className="marker" style={{ top: `${(target / scale) * 100}%` }} />
      </div>
      <div className="stack" style={{ gap: 8, justifyContent: "center" }}>
        <div><div className="muted small">Profundidad real</div><div className="kpi-value">{formatMeters(real)}</div></div>
        <div><div className="muted small">Profundidad objetivo</div><div style={{ fontWeight: 600 }}>{formatMeters(target)}</div></div>
        <div><div className="muted small">Avance</div><div style={{ fontWeight: 600 }}>{formatNumber(percent, 1)} %{real < target ? ` · faltan ${formatMeters(target - real)}` : ""}</div></div>
      </div>
    </div>
  );
}

export function DepthProgressCell({ actual, planned }) {
  const real = Number(actual || 0);
  if (!planned) return <span className="tabular">{formatMeters(real)}</span>;
  return (
    <div style={{ minWidth: 140 }}>
      <div className="row between small tabular"><span>{formatMeters(real)}</span><span className="muted">/ {formatMeters(planned)}</span></div>
      <Progress value={real} max={Number(planned)} />
    </div>
  );
}

const wellSchema = z.object({
  wellCode: f.optText(50),
  name: f.optText(150),
  latitude: f.optNumber(-90, 90),
  longitude: f.optNumber(-180, 180),
  plannedDepthM: f.optNumber(0, 100000),
  diameterMm: f.optNumber(0, 100000),
  technicalNotes: f.optText(12000)
}).refine((v) => (v.latitude == null) === (v.longitude == null), { path: ["longitude"], message: "Proporciona latitud y longitud juntas." });

function CreateWellModal({ project, onClose }) {
  const form = useForm({ wellCode: "", name: "", latitude: "", longitude: "", plannedDepthM: project.targetDepthM ?? "", diameterMm: "", technicalNotes: "" });
  const mutation = useApiMutation((payload) => projectsApi.createWell(project.id, payload), {
    invalidate: [qk.projects, qk.project(project.id)],
    success: (d) => `Pozo ${d.wellCode} registrado.`,
    onSuccess: onClose
  });
  const submit = useFormSubmit(form, wellSchema, mutation, (d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => !(k === "wellCode" && v === null))));
  return (
    <Modal open size="lg" title="Registrar pozo" description={`${project.projectCode} · Si no indicas código se asigna POZO-NN automáticamente.`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="well-form" loading={mutation.isPending}>Registrar</Button></>}>
      <form id="well-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="wellCode" label="Código" maxLength={50} placeholder="Automático" />
          <TextField form={form} name="name" label="Nombre" maxLength={150} />
          <NumberField form={form} name="latitude" label="Latitud" />
          <NumberField form={form} name="longitude" label="Longitud" />
          <NumberField form={form} name="plannedDepthM" label="Profundidad objetivo" suffix="m" min={0} />
          <NumberField form={form} name="diameterMm" label="Diámetro" suffix="mm" min={0} />
          <TextAreaField form={form} name="technicalNotes" label="Observaciones técnicas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

export function WellsPanel({ project }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const wells = useProjectWells(project.id);
  const [creating, setCreating] = useState(false);
  const canCreate = can("projects.create") && !["DELIVERED", "CANCELLED"].includes(project.status);
  return (
    <Card title="Pozos del proyecto" flush actions={canCreate ? <Button size="sm" icon={Plus} onClick={() => setCreating(true)}>Registrar pozo</Button> : null}>
      <DataTable loading={wells.isLoading} error={wells.error} rows={wells.data} onRowClick={(w) => navigate(`/pozos/${w.id}`)}
        empty={<EmptyState title="Sin pozos" description="Registra el pozo o los pozos que se perforarán en este proyecto." />}
        columns={[
          { key: "wellCode", header: "Pozo", render: (w) => <div><div className="cell-title">{w.wellCode}</div><div className="cell-sub">{w.name || ""}</div></div> },
          { key: "status", header: "Estado", render: (w) => <StatusBadge map={WELL_STATUS} value={w.status} /> },
          { key: "depth", header: "Profundidad real / objetivo", render: (w) => <DepthProgressCell actual={w.actualDepthM} planned={w.plannedDepthM} /> },
          { key: "diameterMm", header: "Diámetro", align: "num", render: (w) => (w.diameterMm != null ? `${formatNumber(w.diameterMm)} mm` : "—") },
          { key: "levels", header: "N. estático / dinámico", align: "num", render: (w) => `${formatMeters(w.staticLevelM)} / ${formatMeters(w.dynamicLevelM)}` },
          { key: "coords", header: "Coordenadas", render: (w) => (w.latitude != null ? <span className="mono small">{Number(w.latitude).toFixed(5)}, {Number(w.longitude).toFixed(5)}</span> : "—") }
        ]} />
      {creating && <CreateWellModal project={project} onClose={() => setCreating(false)} />}
    </Card>
  );
}
