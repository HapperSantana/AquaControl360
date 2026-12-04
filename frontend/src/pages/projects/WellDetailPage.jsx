import { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ArrowRight, Pencil } from "lucide-react";
import { projectsApi, wellsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Button, Card, ConfirmDialog, DetailList, FormError, Modal, NumberField, PageHeader, QueryState, StatusBadge, Tabs, TestDataBadge,
  TextAreaField, TextField, f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { PROJECT_STATUS, WELL_STATUS, WELL_TRANSITIONS, statusMeta } from "../../lib/domain.js";
import { formatDateTime, formatMeters, formatNumber, isTestRecord } from "../../lib/format.js";
import { qk, useProject } from "../../lib/queries.js";
import { DepthGauge } from "../../components/domain/WellsPanel.jsx";
import { DrillingLogsPanel, IncidentsPanel } from "../../components/domain/DrillingLogsPanel.jsx";
import { WorkOrdersPanel } from "../../components/domain/WorkOrdersPanel.jsx";
import { ConsumptionsPanel } from "../../components/domain/ConsumptionForms.jsx";

const KEYS = ["name", "latitude", "longitude", "plannedDepthM", "actualDepthM", "diameterMm", "staticLevelM", "dynamicLevelM", "technicalNotes"];
const schema = z.object({
  name: f.optText(150),
  latitude: f.optNumber(-90, 90),
  longitude: f.optNumber(-180, 180),
  plannedDepthM: f.optNumber(0, 100000),
  actualDepthM: f.optNumber(0, 100000),
  diameterMm: f.optNumber(0, 100000),
  staticLevelM: f.optNumber(0, 100000),
  dynamicLevelM: f.optNumber(0, 100000),
  technicalNotes: f.optText(12000)
}).refine((v) => (v.latitude == null) === (v.longitude == null), { path: ["longitude"], message: "Proporciona latitud y longitud juntas." });

function EditWellModal({ well, onClose }) {
  const form = useForm(Object.fromEntries(KEYS.map((k) => [k, well[k] ?? ""])));
  const mutation = useApiMutation((payload) => wellsApi.update(well.id, payload), { invalidate: [qk.wells, qk.projects], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation, (data) => {
    const norm = (k, v) => (v == null || v === "" ? null : k === "name" || k === "technicalNotes" ? v : Number(v));
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => norm(k, well[k]) !== norm(k, v)));
    if (!Object.keys(changed).length) { form.setFormError("No hay cambios por guardar."); return undefined; }
    return changed;
  });
  return (
    <Modal open size="lg" title={`Información técnica · ${well.wellCode}`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="ew-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="ew-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <Alert tone="info">La profundidad real se actualiza automáticamente con cada bitácora. Modifícala manualmente solo para corregir el registro inicial del pozo.</Alert>
        <div className="form-grid">
          <TextField form={form} name="name" label="Nombre" className="span-2" maxLength={150} />
          <NumberField form={form} name="plannedDepthM" label="Profundidad objetivo" suffix="m" min={0} />
          <NumberField form={form} name="actualDepthM" label="Profundidad real" suffix="m" min={0} />
          <NumberField form={form} name="diameterMm" label="Diámetro" suffix="mm" min={0} />
          <div />
          <NumberField form={form} name="staticLevelM" label="Nivel estático" suffix="m" min={0} />
          <NumberField form={form} name="dynamicLevelM" label="Nivel dinámico" suffix="m" min={0} />
          <NumberField form={form} name="latitude" label="Latitud" />
          <NumberField form={form} name="longitude" label="Longitud" />
          <TextAreaField form={form} name="technicalNotes" label="Observaciones técnicas" className="span-all" />
        </div>
      </form>
    </Modal>
  );
}

export default function WellDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const [tab, setTab] = useState("logs");
  const [editing, setEditing] = useState(false);
  const [next, setNext] = useState(null);
  const query = useQuery({ queryKey: [...qk.wells, "detail", id], queryFn: () => wellsApi.get(id), select: (d) => d.well });
  const project = useProject(query.data?.projectId);

  const statusMutation = useApiMutation((status) => (
    status === "DRILLING" && query.data.status === "PLANNED"
      ? projectsApi.startDrilling(query.data.projectId, query.data.id)
      : wellsApi.setStatus(query.data.id, status)
  ), { invalidate: [qk.wells, qk.projects], onSuccess: () => setNext(null) });

  return (
    <QueryState query={query}>
      {(well) => (
        <div className="stack-lg">
          <PageHeader
            breadcrumbs={[{ label: "Proyectos", to: "/proyectos" }, { label: well.projectCode, to: `/proyectos/${well.projectId}?tab=wells` }, { label: well.wellCode }]}
            title={`Pozo ${well.wellCode}${well.name ? ` · ${well.name}` : ""}`}
            badges={<><StatusBadge map={WELL_STATUS} value={well.status} /><TestDataBadge show={isTestRecord(well.customerName, well.projectName)} /></>}
            description={`${well.projectName} · ${well.customerName}`}
            actions={can("projects.update") && (
              <>
                <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>Editar datos técnicos</Button>
                {(WELL_TRANSITIONS[well.status] || []).map((s) => (
                  <Button key={s} variant={s === "DRILLING" ? "water" : s === "CLOSED" ? "ghost" : "secondary"} onClick={() => setNext(s)}>{statusMeta(WELL_STATUS, s).label}</Button>
                ))}
              </>
            )}
          />

          <div className="grid grid-3">
            <Card title="Avance de profundidad"><DepthGauge actual={well.actualDepthM} planned={well.plannedDepthM} /></Card>
            <Card title="Datos técnicos">
              <DetailList items={[
                { label: "Diámetro", value: well.diameterMm != null ? `${formatNumber(well.diameterMm)} mm` : null },
                { label: "Nivel estático", value: formatMeters(well.staticLevelM) },
                { label: "Nivel dinámico", value: formatMeters(well.dynamicLevelM) },
                { label: "Actualizado", value: formatDateTime(well.updatedAt) }
              ]} />
            </Card>
            <Card title="Ubicación">
              <DetailList items={[
                { label: "Coordenadas", value: well.latitude != null ? <span className="mono">{Number(well.latitude).toFixed(6)}, {Number(well.longitude).toFixed(6)}</span> : "Sin coordenadas" },
                { label: "Proyecto", value: well.projectCode }
              ]} />
              {well.latitude != null && <a className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} target="_blank" rel="noreferrer noopener" href={`https://www.google.com/maps?q=${well.latitude},${well.longitude}`}>Ver en mapa</a>}
            </Card>
          </div>
          {well.technicalNotes && <Card title="Observaciones técnicas"><p style={{ whiteSpace: "pre-wrap" }}>{well.technicalNotes}</p></Card>}

          <Tabs active={tab} onChange={setTab} tabs={[
            can("drilling_logs.read") && { id: "logs", label: "Bitácoras" },
            can("drilling_logs.read") && { id: "incidents", label: "Incidentes" },
            can("operations.read") && { id: "orders", label: "Órdenes de trabajo" },
            can("inventory.read") && { id: "consumptions", label: "Consumos" }
          ].filter(Boolean)} />
          {project.data && tab === "logs" && <DrillingLogsPanel project={project.data} fixedWellId={well.id} />}
          {project.data && tab === "incidents" && <IncidentsPanel project={project.data} wellId={well.id} />}
          {tab === "orders" && <WorkOrdersPanel projectId={well.projectId} filterWellId={well.id} />}
          {tab === "consumptions" && <ConsumptionsPanel projectId={well.projectId} wellCode={well.wellCode} />}

          {editing && <EditWellModal well={well} onClose={() => setEditing(false)} />}
          <ConfirmDialog open={Boolean(next)} title="Cambiar estado del pozo" tone={next === "CLOSED" ? "danger" : "primary"}
            message={<span>El pozo pasará de <strong>{statusMeta(WELL_STATUS, well.status).label}</strong> <ArrowRight size={12} /> <strong>{statusMeta(WELL_STATUS, next).label}</strong>.{next === "CLOSED" ? " Este estado es definitivo." : ""}</span>}
            busy={statusMutation.isPending} onClose={() => setNext(null)} onConfirm={() => statusMutation.mutate(next)}>
            {next === "DRILLING" && project.data && project.data.status !== "IN_PROGRESS" && (
              <Alert tone="warning">El proyecto está en «{statusMeta(PROJECT_STATUS, project.data.status).label}». Para iniciar la perforación debe estar En ejecución; el servidor rechazará el cambio.</Alert>
            )}
          </ConfirmDialog>
        </div>
      )}
    </QueryState>
  );
}
