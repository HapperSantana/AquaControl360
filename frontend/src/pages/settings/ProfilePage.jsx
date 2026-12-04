import { z } from "zod";
import { KeyRound } from "lucide-react";
import { authApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { Badge, Button, Card, DetailList, FormError, PageHeader, TextField, useApiMutation, useForm, useFormSubmit } from "../../components/ui/index.js";

const schema = z.object({
  currentPassword: z.string().min(1, "Ingresa tu contraseña actual.").max(128),
  newPassword: z.string().min(12, "La nueva contraseña debe tener al menos 12 caracteres.").max(128),
  confirmPassword: z.string()
}).refine((v) => v.newPassword === v.confirmPassword, { path: ["confirmPassword"], message: "Las contraseñas no coinciden." })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ["newPassword"], message: "La nueva contraseña debe ser distinta de la actual." });

export default function ProfilePage() {
  const { user } = useAuth();
  const form = useForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const mutation = useApiMutation((payload) => authApi.changePassword(payload), { onSuccess: () => form.reset({ currentPassword: "", newPassword: "", confirmPassword: "" }) });
  const submit = useFormSubmit(form, schema, mutation, ({ currentPassword, newPassword }) => ({ currentPassword, newPassword }));
  const grouped = (user?.permissions || []).reduce((acc, code) => {
    const module = code.split(".")[0];
    (acc[module] = acc[module] || []).push(code);
    return acc;
  }, {});

  return (
    <div className="stack-lg">
      <PageHeader title="Mi cuenta" description="Datos de tu usuario, permisos asignados y cambio de contraseña." />
      <div className="grid grid-2">
        <Card title="Usuario">
          <DetailList items={[
            { label: "Nombre", value: user?.fullName },
            { label: "Correo", value: user?.email },
            { label: "Rol", value: user?.role },
            { label: "Empleado vinculado", value: user?.employeeId ? `#${user.employeeId}` : "—" }
          ]} />
        </Card>
        <Card title="Cambiar contraseña">
          <form className="stack" onSubmit={submit} noValidate>
            <FormError form={form} />
            <TextField form={form} name="currentPassword" label="Contraseña actual" type="password" autoComplete="current-password" required />
            <TextField form={form} name="newPassword" label="Nueva contraseña" type="password" autoComplete="new-password" required hint="Mínimo 12 caracteres." />
            <TextField form={form} name="confirmPassword" label="Confirmar nueva contraseña" type="password" autoComplete="new-password" required />
            <div className="form-actions"><Button type="submit" icon={KeyRound} loading={mutation.isPending}>Actualizar contraseña</Button></div>
          </form>
        </Card>
      </div>
      <Card title="Permisos del rol" subtitle={`${user?.permissions?.length || 0} permisos`}>
        <div className="stack">
          {Object.entries(grouped).sort().map(([module, codes]) => (
            <div key={module} className="row" style={{ alignItems: "flex-start" }}>
              <strong style={{ minWidth: 140 }} className="small">{module}</strong>
              <div className="row" style={{ gap: 6 }}>{codes.map((c) => <Badge key={c} plain tone="info">{c}</Badge>)}</div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
