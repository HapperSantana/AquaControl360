import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Eye, Power, Shield, UserPlus } from "lucide-react";
import { usersApi } from "../../api/services.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import {
  Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, ErrorState, FormError, Loader, Modal, PageHeader, SelectField, Tabs, TextField,
  f, useApiMutation, useForm, useFormSubmit
} from "../../components/ui/index.js";
import { formatDateTime } from "../../lib/format.js";
import { qk, useEmployees, useRoles } from "../../lib/queries.js";

function CreateUserModal({ onClose }) {
  const roles = useRoles();
  const employees = useEmployees();
  const form = useForm({ fullName: "", email: "", password: "", roleId: "", employeeId: "" });
  const schema = z.object({
    fullName: f.text(2, 150, "El nombre"),
    email: z.string().trim().email("Correo inválido.").max(190),
    password: z.string().min(12, "Mínimo 12 caracteres.").max(128),
    roleId: f.id("Selecciona el rol."),
    employeeId: f.optId()
  });
  const mutation = useApiMutation((payload) => usersApi.create(payload), { invalidate: [qk.users], onSuccess: onClose });
  const submit = useFormSubmit(form, schema, mutation);
  return (
    <Modal open size="lg" title="Nuevo usuario" description="La contraseña inicial debe comunicarse por un canal seguro; el usuario puede cambiarla en «Mi cuenta»." onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="user-form" loading={mutation.isPending}>Crear usuario</Button></>}>
      <form id="user-form" className="stack" onSubmit={submit} noValidate autoComplete="off">
        <FormError form={form} />
        <div className="form-grid">
          <TextField form={form} name="fullName" label="Nombre completo" required className="span-2" />
          <TextField form={form} name="email" label="Correo" type="email" required autoComplete="off" />
          <TextField form={form} name="password" label="Contraseña inicial" type="password" required autoComplete="new-password" hint="Mínimo 12 caracteres." />
          <SelectField form={form} name="roleId" label="Rol" required options={(roles.data || []).filter((r) => r.is_active).map((r) => ({ value: r.id, label: r.name }))} />
          <SelectField form={form} name="employeeId" label="Empleado vinculado" placeholder="Ninguno" options={(employees.data || []).map((e) => ({ value: e.id, label: `${e.employeeNumber} · ${e.fullName}` }))} />
        </div>
      </form>
    </Modal>
  );
}

function RoleModal({ user, onClose }) {
  const roles = useRoles();
  const form = useForm({ roleId: String(user.role_id) });
  const mutation = useApiMutation((payload) => usersApi.changeRole(user.id, payload.roleId), { invalidate: [qk.users], onSuccess: onClose });
  const submit = useFormSubmit(form, z.object({ roleId: f.id("Selecciona el rol.") }), mutation);
  return (
    <Modal open title={`Cambiar rol · ${user.full_name}`} onClose={onClose} busy={mutation.isPending}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button type="submit" form="role-form" loading={mutation.isPending}>Guardar</Button></>}>
      <form id="role-form" className="stack" onSubmit={submit} noValidate>
        <FormError form={form} />
        <SelectField form={form} name="roleId" label="Rol" required placeholder={null} options={(roles.data || []).filter((r) => r.is_active).map((r) => ({ value: r.id, label: r.name }))} />
      </form>
    </Modal>
  );
}

function RolePermissionsModal({ role, onClose }) {
  const query = useQuery({ queryKey: [...qk.users, "role-permissions", role.id], queryFn: () => usersApi.rolePermissions(role.id) });
  return (
    <Modal open size="lg" title={`Permisos · ${role.name}`} description="Consulta de solo lectura. La edición de permisos por rol está reservada al Administrador." onClose={onClose}>
      {query.isLoading ? <Loader /> : query.isError ? <ErrorState error={query.error} /> : (
        <DataTable rows={query.data.permissions} empty={<EmptyState title="Sin permisos" />} columns={[
          { key: "module", header: "Módulo" },
          { key: "code", header: "Código", render: (p) => <span className="mono small">{p.code}</span> },
          { key: "description", header: "Descripción", render: (p) => p.description || "—" }
        ]} />
      )}
    </Modal>
  );
}

export default function UsersPage() {
  const { user: me } = useAuth();
  const [tab, setTab] = useState("users");
  const [modal, setModal] = useState(null);
  const users = useQuery({ queryKey: [...qk.users, "list"], queryFn: usersApi.list, select: (d) => d.users });
  const roles = useRoles();
  const statusMutation = useApiMutation(({ id, isActive }) => usersApi.changeStatus(id, isActive), { invalidate: [qk.users], onSuccess: () => setModal(null) });

  return (
    <div className="stack-lg">
      <PageHeader title="Usuarios y roles" description="Cuentas de acceso, roles y permisos. El backend vuelve a validar permisos en cada solicitud."
        actions={tab === "users" ? <Button icon={UserPlus} onClick={() => setModal({ type: "create" })}>Nuevo usuario</Button> : null} />
      <Tabs active={tab} onChange={setTab} tabs={[{ id: "users", label: "Usuarios" }, { id: "roles", label: "Roles" }]} />
      {tab === "users" && (
        <Card flush>
          <DataTable loading={users.isLoading} error={users.error} onRetry={users.refetch} rows={users.data}
            columns={[
              { key: "full_name", header: "Usuario", render: (u) => <div><div className="cell-title">{u.full_name}{u.id === me?.userId && <span className="muted small"> (tú)</span>}</div><div className="cell-sub">{u.email}</div></div> },
              { key: "role_name", header: "Rol", render: (u) => <Badge tone="info" plain>{u.role_name}</Badge> },
              { key: "employee", header: "Empleado", render: (u) => (u.employee_number ? `${u.employee_number} · ${u.job_title || ""}` : "—") },
              { key: "last_login_at", header: "Último acceso", render: (u) => formatDateTime(u.last_login_at) },
              { key: "is_active", header: "Estado", render: (u) => <Badge tone={u.is_active ? "success" : "neutral"}>{u.is_active ? "Activo" : "Inactivo"}</Badge> },
              { key: "actions", header: "", className: "actions", render: (u) => (u.id === me?.userId ? null : (
                <>
                  <Button size="sm" variant="ghost" icon={Shield} onClick={() => setModal({ type: "role", user: u })}>Rol</Button>
                  <Button size="sm" variant="ghost" icon={Power} onClick={() => setModal({ type: "status", user: u })}>{u.is_active ? "Desactivar" : "Activar"}</Button>
                </>
              )) }
            ]} />
        </Card>
      )}
      {tab === "roles" && (
        <Card flush>
          <DataTable loading={roles.isLoading} error={roles.error} rows={roles.data}
            columns={[
              { key: "name", header: "Rol", render: (r) => <span className="cell-title">{r.name}</span> },
              { key: "description", header: "Descripción", render: (r) => r.description || "—" },
              { key: "permission_count", header: "Permisos", align: "num" },
              { key: "is_active", header: "Estado", render: (r) => <Badge tone={r.is_active ? "success" : "neutral"}>{r.is_active ? "Activo" : "Inactivo"}</Badge> },
              { key: "actions", header: "", className: "actions", render: (r) => <Button size="sm" variant="ghost" icon={Eye} onClick={() => setModal({ type: "perms", role: r })}>Ver permisos</Button> }
            ]} />
        </Card>
      )}
      {modal?.type === "create" && <CreateUserModal onClose={() => setModal(null)} />}
      {modal?.type === "role" && <RoleModal user={modal.user} onClose={() => setModal(null)} />}
      {modal?.type === "perms" && <RolePermissionsModal role={modal.role} onClose={() => setModal(null)} />}
      <ConfirmDialog open={modal?.type === "status"} title={modal?.user?.is_active ? "Desactivar usuario" : "Activar usuario"} tone={modal?.user?.is_active ? "danger" : "success"}
        message={modal?.user?.is_active ? `${modal?.user?.full_name} perderá el acceso de inmediato, aun con una sesión abierta.` : `${modal?.user?.full_name} podrá iniciar sesión nuevamente.`}
        busy={statusMutation.isPending} onClose={() => setModal(null)} onConfirm={() => statusMutation.mutate({ id: modal.user.id, isActive: !modal.user.is_active })} />
    </div>
  );
}
