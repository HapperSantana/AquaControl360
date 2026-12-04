import { Navigate, useLocation } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "./AuthContext.jsx";
import { EmptyState, LinkButton, Loader } from "../components/ui/core.jsx";

/** Protege las rutas privadas: sin sesión válida redirige al inicio de sesión. */
export function ProtectedRoute({ children }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "checking") return <div style={{ paddingTop: "20vh" }}><Loader label="Validando sesión…" /></div>;
  if (status !== "authenticated") return <Navigate to="/login" replace state={{ from: location }} />;
  return children;
}

/** Bloquea una página si el rol no tiene el permiso requerido por su endpoint. */
export function RequirePermission({ permission, any, children }) {
  const { can, canAny } = useAuth();
  const allowed = any ? canAny(any) : can(permission);
  if (allowed) return children;
  return (
    <div className="card">
      <EmptyState
        icon={ShieldAlert}
        title="Acceso restringido"
        description={`Tu rol no cuenta con el permiso requerido (${Array.isArray(permission) ? permission.join(", ") : permission || any?.join(" o ")}). Solicítalo al administrador del sistema.`}
        action={<LinkButton to="/">Ir al dashboard</LinkButton>}
      />
    </div>
  );
}
