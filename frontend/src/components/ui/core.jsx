import { AlertTriangle, CheckCircle2, ChevronRight, Info, Inbox, RefreshCw, XCircle, FlaskConical } from "lucide-react";
import { Link } from "react-router-dom";
import { statusMeta } from "../../lib/domain.js";

export function Button({ variant = "primary", size, icon: Icon, loading, children, className = "", type = "button", ...props }) {
  const classes = ["btn", `btn-${variant}`, size === "sm" ? "btn-sm" : "", !children ? "btn-icon" : "", className].filter(Boolean).join(" ");
  return (
    <button type={type} className={classes} disabled={loading || props.disabled} aria-busy={loading || undefined} {...props}>
      {loading ? <span className="spinner" aria-hidden="true" /> : Icon ? <Icon size={size === "sm" ? 14 : 16} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function LinkButton({ to, variant = "secondary", size, icon: Icon, children }) {
  return (
    <Link to={to} className={["btn", `btn-${variant}`, size === "sm" ? "btn-sm" : ""].join(" ")}>
      {Icon ? <Icon size={size === "sm" ? 14 : 16} aria-hidden="true" /> : null}
      {children}
    </Link>
  );
}

export function Badge({ tone = "neutral", children, plain }) {
  return <span className={`badge badge-${tone}${plain ? " plain" : ""}`}>{children}</span>;
}

export function StatusBadge({ map, value }) {
  const meta = statusMeta(map, value);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function TestDataBadge({ show = true }) {
  if (!show) return null;
  return (
    <span className="badge badge-test" title="Registro de demostración del escenario de pruebas integral">
      <FlaskConical size={12} aria-hidden="true" /> Datos de prueba
    </span>
  );
}

export function Card({ title, subtitle, actions, children, flush, className = "" }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-header">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <div className="sub">{subtitle}</div>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      <div className={`card-body${flush ? " flush" : ""}`}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions, breadcrumbs, badges }) {
  return (
    <div className="page-header">
      <div className="titles">
        {breadcrumbs?.length ? (
          <nav className="breadcrumbs" aria-label="Ruta de navegación">
            {breadcrumbs.map((crumb, index) => (
              <span key={crumb.label} className="row" style={{ gap: 6 }}>
                {crumb.to ? <Link to={crumb.to}>{crumb.label}</Link> : <span>{crumb.label}</span>}
                {index < breadcrumbs.length - 1 && <ChevronRight size={12} aria-hidden="true" />}
              </span>
            ))}
          </nav>
        ) : null}
        <div className="row" style={{ gap: 10 }}>
          <h1>{title}</h1>
          {badges}
        </div>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

const ALERT_ICONS = { info: Info, warning: AlertTriangle, danger: XCircle, success: CheckCircle2 };
export function Alert({ tone = "info", title, children }) {
  const Icon = ALERT_ICONS[tone] || Info;
  return (
    <div className={`alert alert-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={16} aria-hidden="true" />
      <div>
        {title && <strong style={{ display: "block" }}>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title = "Sin registros", description, action }) {
  return (
    <div className="state">
      <div className="state-icon"><Icon size={22} aria-hidden="true" /></div>
      <h3>{title}</h3>
      {description && <p style={{ maxWidth: 420 }}>{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = "No fue posible cargar la información" }) {
  const status = error?.status;
  const message = status === 403
    ? "Tu rol no tiene permiso para consultar esta información. Solicita el acceso al administrador."
    : error?.message || "Ocurrió un error inesperado.";
  return (
    <div className="state error">
      <div className="state-icon"><XCircle size={22} aria-hidden="true" /></div>
      <h3>{status === 403 ? "Acceso restringido" : title}</h3>
      <p style={{ maxWidth: 460 }}>{message}</p>
      {onRetry && status !== 403 && <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>Reintentar</Button>}
    </div>
  );
}

export function Loader({ label = "Cargando información…" }) {
  return (
    <div className="page-loader" role="status">
      <span className="spinner" style={{ width: 22, height: 22 }} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

/** Envuelve una consulta de React Query mostrando carga/error/contenido. */
export function QueryState({ query, children, loadingLabel, errorTitle }) {
  if (query.isLoading) return <Loader label={loadingLabel} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} title={errorTitle} />;
  return children(query.data);
}

export function KpiCard({ label, value, hint, icon: Icon, tone = "info", onClick, loading }) {
  return (
    <div className={`kpi tone-${tone}${onClick ? " is-link" : ""}`} onClick={onClick} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (event) => { if (event.key === "Enter") onClick(); } : undefined}>
      <span className="kpi-label">{Icon && <Icon size={14} aria-hidden="true" />}{label}</span>
      {loading ? <span className="skeleton" style={{ height: 26, width: "60%" }} /> : <span className="kpi-value">{value}</span>}
      {hint && <span className="kpi-hint">{hint}</span>}
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button key={tab.id} role="tab" aria-selected={active === tab.id} className={`tab${active === tab.id ? " active" : ""}`} onClick={() => onChange(tab.id)}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function DetailList({ items }) {
  return (
    <dl className="dl">
      {items.filter(Boolean).map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Progress({ value, max, large }) {
  const percent = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`progress${large ? " lg" : ""}`} role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}
