import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { CheckCircle2, Droplets, Eye, EyeOff, LogIn } from "lucide-react";
import { useAuth } from "../auth/AuthContext.jsx";
import { Alert, Button } from "../components/ui/core.jsx";
import { Field, useForm } from "../components/ui/form.jsx";

const schema = z.object({
  email: z.string().trim().min(1, "Ingresa tu correo electrónico.").email("Correo electrónico inválido.").max(190),
  password: z.string().min(1, "Ingresa tu contraseña.").max(128)
});

export default function LoginPage() {
  const { login, status, expired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const form = useForm({ email: "", password: "" });
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  if (status === "authenticated") return <Navigate to={location.state?.from?.pathname || "/"} replace />;

  const onSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    const data = form.validate(schema);
    if (!data) return;
    setSubmitting(true);
    try {
      await login(data.email, data.password);
      navigate(location.state?.from?.pathname || "/", { replace: true });
    } catch (error) {
      form.applyServerError(error);
      form.set("password", "");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-hero">
        <div className="row" style={{ gap: 12 }}>
          <div className="logo" style={{ width: 40, height: 40, borderRadius: 10, background: "var(--teal-500)", display: "grid", placeItems: "center", color: "#fff" }}>
            <Droplets size={22} aria-hidden="true" />
          </div>
          <div>
            <strong style={{ color: "#fff", fontSize: 17, display: "block" }}>AquaControl 360</strong>
            <span style={{ fontSize: 12, color: "#8fa6c6" }}>SOIL-MEX · Perforación y equipamiento de pozos</span>
          </div>
        </div>
        <div>
          <h1>Sistema Integral de Gestión de Pozos de Agua</h1>
          <p>Controla en un solo lugar la operación comercial, la perforación en campo, los recursos y las finanzas de cada proyecto.</p>
          <ul>
            <li><CheckCircle2 size={18} /> Bitácoras de perforación con continuidad de profundidad</li>
            <li><CheckCircle2 size={18} /> Costos reconocidos, cobranza y flujo de efectivo por proyecto</li>
            <li><CheckCircle2 size={18} /> Productividad por pozo, maquinaria y jornada</li>
          </ul>
        </div>
        <span style={{ fontSize: 12, color: "#7f95b5" }}>Acceso exclusivo para personal autorizado.</span>
      </section>

      <section className="login-panel">
        <form className="login-card stack" onSubmit={onSubmit} noValidate>
          <div>
            <h2>Iniciar sesión</h2>
            <p className="muted" style={{ marginTop: 4 }}>Ingresa con tu cuenta corporativa.</p>
          </div>
          {expired && <Alert tone="warning">Tu sesión expiró o fue revocada. Inicia sesión nuevamente.</Alert>}
          {form.formError && <Alert tone="danger">{form.formError}</Alert>}
          <Field label="Correo electrónico" name="email" error={form.errors.email} required>
            <input className="input" type="email" autoComplete="username" {...form.bind("email")} />
          </Field>
          <Field label="Contraseña" name="password" error={form.errors.password} required>
            <div className="input-suffix">
              <input className="input" type={showPassword ? "text" : "password"} autoComplete="current-password" {...form.bind("password")} />
              <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", background: "none", border: 0, cursor: "pointer", color: "var(--gray-500)" }}>
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </Field>
          <Button type="submit" icon={LogIn} loading={submitting} style={{ width: "100%", height: 40 }}>Entrar</Button>
          <p className="muted small">Tras 10 intentos fallidos el acceso se bloquea temporalmente durante 15 minutos.</p>
        </form>
      </section>
    </div>
  );
}
