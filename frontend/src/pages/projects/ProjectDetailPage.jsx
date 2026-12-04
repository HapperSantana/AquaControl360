import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, Fuel, MapPin, Pencil, Droplet } from "lucide-react";
import { projectsApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Alert, Badge, Button, Card, ConfirmDialog, DataTable, DetailList, EmptyState, KpiCard, PageHeader, QueryState, StatusBadge, Tabs,
  TestDataBadge, useApiMutation
} from "../../components/ui/index.js";
import { CONTRACT_STATUS, PROJECT_STATUS, PROJECT_TRANSITIONS, WELL_STATUS, statusMeta } from "../../lib/domain.js";
import { formatDate, formatDateTime, formatMeters, formatMoney, formatPercent, formatHours, formatLiters, isTestRecord } from "../../lib/format.js";
import { qk, useFinanceSummary, useProject } from "../../lib/queries.js";
import { WellsPanel, DepthProgressCell } from "../../components/domain/WellsPanel.jsx";
import { WorkOrdersPanel } from "../../components/domain/WorkOrdersPanel.jsx";
import { MachineryAssignmentsPanel, PersonnelPanel } from "../../components/domain/AssignmentsPanel.jsx";
import { DrillingLogsPanel, IncidentsPanel } from "../../components/domain/DrillingLogsPanel.jsx";
import { ConsumptionsPanel, FluidApplicationForm, FuelIssueForm } from "../../components/domain/ConsumptionForms.jsx";
import { BudgetsPanel, CostsPanel, ProjectFinancePanel, useOperationsSummary } from "../../components/domain/ProjectFinancePanels.jsx";
import { ProductivityDashboard } from "../../components/domain/ProductivityDashboard.jsx";
import { ProjectFormModal } from "./ProjectForm.jsx";

const STATUS_ACTION = { PLANNED: "Planear", IN_PROGRESS: "Iniciar / reanudar ejecución", ON_HOLD: "Poner en pausa", TESTING: "Pasar a pruebas", COMPLETED: "Concluir", DELIVERED: "Entregar", CANCELLED: "Cancelar" };

function SummaryTab({ project, onTab }) {
  const { can } = useAuth();
  const ops = useOperationsSummary(project.id);
  const fin = useFinanceSummary(project.id);
  const s = fin.data?.summary;
  const wells = project.wells;
  const activeOrders = project.workOrders.filter((o) => ["SCHEDULED", "IN_PROGRESS", "PAUSED"].includes(o.status)).length;
  return (
    <div className="stack-lg">
      <div className="kpi-grid">
        <KpiCard label="Pozos" value={wells.length} hint={`${wells.filter((w) => w.status === "DRILLING").length} en perforación`} tone="water" onClick={() => onTab("wells")} />
        <KpiCard label="Órdenes de trabajo" value={project.workOrders.length} hint={`${activeOrders} activas`} tone="info" onClick={() => onTab("orders")} />
        {can("costs.read") && <KpiCard label="Metros perforados" value={formatMeters(ops.data?.metersDrilled)} hint={`${ops.data?.drillingDays ?? 0} bitácora(s)`} tone="water" loading={ops.isLoading} onClick={() => onTab("logs")} />}
        {can("costs.read") && <KpiCard label="Horas efectivas" value={formatHours(ops.data?.effectiveHours)} hint={`Inactividad ${formatHours(ops.data?.downtimeHours)}`} tone="success" loading={ops.isLoading} />}
        {can("costs.read") && <KpiCard label="Combustible" value={formatLiters(ops.data?.fuelLiters)} hint={formatMoney(ops.data?.fuelCost)} tone="navy" loading={ops.isLoading} onClick={() => onTab("inventory")} />}
        <KpiCard label="Importe contratado" value={formatMoney(project.contractedAmount)} tone="navy" />
        {s && <KpiCard label="Costos reconocidos" value={formatMoney(s.recognizedCosts)} hint={`Costo por metro ${formatMoney(s.costPerDrilledMeter)}`} tone="warning" onClick={() => onTab("costs")} />}
        {s && <KpiCard label="Utilidad proyectada" value={formatMoney(s.projectedProfit)} hint={`Margen ${formatPercent(s.projectedMarginPercent)}`} tone={Number(s.projectedProfit) < 0 ? "danger" : "success"} onClick={() => onTab("finance")} />}
        {s && <KpiCard label="Saldo por cobrar" value={formatMoney(s.receivablesOutstanding)} hint={`Cobros aplicados ${formatMoney(s.collectionsApplied)}`} tone="info" onClick={() => onTab("finance")} />}
      </div>
      <div className="grid grid-2">
        <Card title="Avance de pozos" flush>
          <DataTable rows={wells} empty={<EmptyState title="Sin pozos registrados" />} columns={[
            { key: "wellCode", header: "Pozo", render: (w) => <span className="cell-title">{w.wellCode}</span> },
            { key: "status", header: "Estado", render: (w) => <StatusBadge map={WELL_STATUS} value={w.status} /> },
            { key: "depth", header: "Profundidad", render: (w) => <DepthProgressCell actual={w.actualDepthM} planned={w.plannedDepthM} /> }
          ]} />
        </Card>
        <Card title="Datos clave">
          <DetailList items={[
            { label: "Cliente", value: project.customerName },
            { label: "Cotización origen", value: project.quotationNumber || "Proyecto directo" },
            { label: "Responsable", value: project.projectManagerName },
            { label: "Ubicación", value: [project.municipality, project.state].filter(Boolean).join(", ") || null },
            { label: "Inicio plan. / real", value: `${formatDate(project.plannedStartDate)} / ${formatDate(project.actualStartDate)}` },
            { label: "Término plan. / real", value: `${formatDate(project.plannedEndDate)} / ${formatDate(project.actualEndDate)}` },
            { label: "Profundidad objetivo", value: formatMeters(project.targetDepthM) },
            { label: "Contratos", value: project.contracts.length }
          ]} />
        </Card>
      </div>
    </div>
  );
}

function InfoTab({ project }) {
  return (
    <div className="grid grid-2">
      <Card title="Información general">
        <DetailList items={[
          { label: "Código", value: <span className="mono">{project.projectCode}</span> },
          { label: "Estado", value: <StatusBadge map={PROJECT_STATUS} value={project.status} /> },
          { label: "Cliente", value: project.customerName },
          { label: "Cotización", value: project.quotationNumber },
          { label: "Responsable", value: project.projectManagerName },
          { label: "Importe contratado", value: formatMoney(project.contractedAmount) },
          { label: "Profundidad objetivo", value: formatMeters(project.targetDepthM) },
          { label: "Creado", value: formatDateTime(project.createdAt) },
          { label: "Actualizado", value: formatDateTime(project.updatedAt) }
        ]} />
        {project.description && <p style={{ marginTop: 16, whiteSpace: "pre-wrap" }}>{project.description}</p>}
      </Card>
      <Card title="Ubicación y calendario">
        <DetailList items={[
          { label: "Dirección del sitio", value: project.siteAddress },
          { label: "Municipio", value: project.municipality },
          { label: "Estado", value: project.state },
          { label: "Coordenadas", value: project.latitude != null ? <span className="mono">{Number(project.latitude).toFixed(6)}, {Number(project.longitude).toFixed(6)}</span> : null },
          { label: "Inicio planeado", value: formatDate(project.plannedStartDate) },
          { label: "Inicio real", value: formatDate(project.actualStartDate) },
          { label: "Término planeado", value: formatDate(project.plannedEndDate) },
          { label: "Término real", value: formatDate(project.actualEndDate) }
        ]} />
        {project.latitude != null && (
          <a className="btn btn-secondary btn-sm" style={{ marginTop: 16 }} target="_blank" rel="noreferrer noopener"
            href={`https://www.google.com/maps?q=${project.latitude},${project.longitude}`}><MapPin size={14} /> Ver en mapa</a>
        )}
      </Card>
      {project.localizationStudies?.length > 0 && (
        <Card title="Estudios de localización" flush>
          <DataTable rows={project.localizationStudies} columns={[
            { key: "studyCode", header: "Estudio", render: (s) => <span className="mono">{s.studyCode}</span> },
            { key: "siteName", header: "Sitio" },
            { key: "studyDate", header: "Fecha", render: (s) => formatDate(s.studyDate) },
            { key: "status", header: "Estado", render: (s) => <Badge>{s.status}</Badge> }
          ]} />
        </Card>
      )}
    </div>
  );
}

export function ContractsTable({ contracts }) {
  return (
    <DataTable rows={contracts} empty={<EmptyState title="Sin contratos" description="Los contratos se generan en borrador al convertir una cotización aceptada en proyecto." />}
      columns={[
        { key: "contractNumber", header: "Número", render: (c) => <span className="mono cell-title">{c.contractNumber}</span> },
        { key: "contractAmount", header: "Importe", align: "num", render: (c) => formatMoney(c.contractAmount) },
        { key: "signedDate", header: "Fecha de firma", render: (c) => formatDate(c.signedDate) },
        { key: "status", header: "Estado", render: (c) => <StatusBadge map={CONTRACT_STATUS} value={c.status} /> },
        { key: "paymentTerms", header: "Condiciones", render: (c) => <span className="small" style={{ whiteSpace: "pre-wrap" }}>{c.paymentTerms || "—"}</span> },
        { key: "documentPath", header: "Documento", render: (c) => (c.documentPath ? <span className="small mono">{c.documentPath}</span> : <span className="muted small">Sin documento</span>) }
      ]} />
  );
}

function InventoryTab({ project }) {
  const { can } = useAuth();
  const [form, setForm] = useState(null);
  return (
    <div className="stack-lg">
      <div className="row">
        {can("fuel.manage") && <Button variant={form === "fuel" ? "primary" : "secondary"} icon={Fuel} onClick={() => setForm(form === "fuel" ? null : "fuel")}>Cargar combustible</Button>}
        {can("fluids.manage") && <Button variant={form === "fluid" ? "water" : "secondary"} icon={Droplet} onClick={() => setForm(form === "fluid" ? null : "fluid")}>Aplicar fluido de perforación</Button>}
      </div>
      {form === "fuel" && <Card title="Carga de combustible a maquinaria"><FuelIssueForm projectId={project.id} /></Card>}
      {form === "fluid" && <Card title="Aplicación de fluido de perforación"><FluidApplicationForm projectId={project.id} /></Card>}
      <ConsumptionsPanel projectId={project.id} />
    </div>
  );
}

export default function ProjectDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "summary";
  const setTab = (next) => setParams({ tab: next }, { replace: true });
  const query = useProject(id);
  const [editing, setEditing] = useState(false);
  const [nextStatus, setNextStatus] = useState(null);
  const statusMutation = useApiMutation((status) => projectsApi.setStatus(id, status), { invalidate: [qk.projects], onSuccess: () => setNextStatus(null) });

  const tabs = [
    { id: "summary", label: "Resumen" },
    { id: "info", label: "Información general" },
    { id: "wells", label: "Pozos" },
    can("operations.read") && { id: "orders", label: "Órdenes de trabajo" },
    { id: "contracts", label: "Contratos" },
    can("operations.read") && { id: "machinery", label: "Maquinaria" },
    can("operations.read") && { id: "personnel", label: "Personal" },
    can("drilling_logs.read") && { id: "logs", label: "Bitácoras" },
    can("drilling_logs.read") && { id: "incidents", label: "Incidentes" },
    (can("inventory.read") || can("fuel.manage") || can("fluids.manage")) && { id: "inventory", label: "Inventario y consumos" },
    can("finance.projects.read") && { id: "costs", label: "Costos" },
    can("finance.projects.read") && { id: "budgets", label: "Presupuestos" },
    { id: "finance", label: "Finanzas" },
    can("operations.read") && { id: "productivity", label: "Productividad" }
  ].filter(Boolean);

  return (
    <QueryState query={query}>
      {(project) => (
        <div className="stack-lg">
          <PageHeader
            breadcrumbs={[{ label: "Proyectos", to: "/proyectos" }, { label: project.projectCode }]}
            title={project.name}
            badges={<><StatusBadge map={PROJECT_STATUS} value={project.status} /><TestDataBadge show={isTestRecord(project.customerName, project.name)} /></>}
            description={`${project.projectCode} · ${project.customerName}${project.municipality ? ` · ${project.municipality}, ${project.state || ""}` : ""}`}
            actions={can("projects.update") && (
              <>
                <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>Editar</Button>
                {(PROJECT_TRANSITIONS[project.status] || []).map((s) => (
                  <Button key={s} variant={s === "CANCELLED" ? "ghost" : s === "IN_PROGRESS" ? "water" : "secondary"} onClick={() => setNextStatus(s)}>{STATUS_ACTION[s]}</Button>
                ))}
              </>
            )}
          />
          {project.status !== "IN_PROGRESS" && ["PLANNED", "ON_HOLD", "TESTING"].includes(project.status) && (
            <Alert tone="info">Para registrar bitácoras de perforación el proyecto debe estar <strong>En ejecución</strong>.</Alert>
          )}
          <Tabs tabs={tabs} active={tabs.some((t) => t.id === tab) ? tab : "summary"} onChange={setTab} />

          {tab === "summary" && <SummaryTab project={project} onTab={setTab} />}
          {tab === "info" && <InfoTab project={project} />}
          {tab === "wells" && <WellsPanel project={project} />}
          {tab === "orders" && <WorkOrdersPanel projectId={project.id} />}
          {tab === "contracts" && <Card title="Contratos" flush><ContractsTable contracts={project.contracts} /></Card>}
          {tab === "machinery" && <MachineryAssignmentsPanel projectId={project.id} />}
          {tab === "personnel" && <PersonnelPanel projectId={project.id} />}
          {tab === "logs" && <DrillingLogsPanel project={project} />}
          {tab === "incidents" && <IncidentsPanel project={project} />}
          {tab === "inventory" && <InventoryTab project={project} />}
          {tab === "costs" && <CostsPanel projectId={project.id} />}
          {tab === "budgets" && <BudgetsPanel projectId={project.id} />}
          {tab === "finance" && <ProjectFinancePanel project={project} />}
          {tab === "productivity" && <ProductivityDashboard projectId={project.id} />}

          {editing && <ProjectFormModal project={project} onClose={() => setEditing(false)} />}
          <ConfirmDialog open={Boolean(nextStatus)} title="Cambiar estado del proyecto" tone={nextStatus === "CANCELLED" ? "danger" : "primary"}
            message={<span>El proyecto pasará de <strong>{statusMeta(PROJECT_STATUS, project.status).label}</strong> <ArrowRight size={12} /> <strong>{statusMeta(PROJECT_STATUS, nextStatus).label}</strong>.
              {nextStatus === "IN_PROGRESS" && !project.actualStartDate ? " Se registrará la fecha de inicio real." : ""}
              {["COMPLETED", "DELIVERED"].includes(nextStatus) && !project.actualEndDate ? " Se registrará la fecha de término real." : ""}
              {["CANCELLED", "DELIVERED"].includes(nextStatus) ? " Este estado es definitivo." : ""}</span>}
            busy={statusMutation.isPending} onClose={() => setNextStatus(null)} onConfirm={() => statusMutation.mutate(nextStatus)} />
        </div>
      )}
    </QueryState>
  );
}
