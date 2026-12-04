import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authApi } from "../api/services.js";
import { SESSION_EXPIRED_EVENT, getToken, setToken } from "../api/client.js";

const AuthContext = createContext(null);

/**
 * Sesión basada en el JWT del backend. El token se guarda en sessionStorage
 * (se elimina al cerrar la pestaña) y el usuario/permisos se revalidan con
 * GET /api/auth/me al cargar la aplicación.
 */
export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(() => (getToken() ? "checking" : "anonymous"));
  const [expired, setExpired] = useState(false);

  const clearSession = useCallback(() => {
    setToken(null);
    setUser(null);
    setStatus("anonymous");
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    if (status !== "checking") return;
    let cancelled = false;
    authApi.me()
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
        setStatus("authenticated");
      })
      .catch(() => {
        if (cancelled) return;
        clearSession();
      });
    return () => { cancelled = true; };
  }, [status, clearSession]);

  useEffect(() => {
    const onExpired = () => {
      setExpired(true);
      clearSession();
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [clearSession]);

  const login = useCallback(async (email, password) => {
    const data = await authApi.login(email, password);
    setToken(data.token);
    // El login devuelve el usuario con sus permisos; se normaliza con /me.
    setUser({
      userId: data.user.id,
      fullName: data.user.fullName,
      email: data.user.email,
      roleId: data.user.roleId,
      role: data.user.role,
      employeeId: data.user.employeeId,
      permissions: data.user.permissions || []
    });
    setExpired(false);
    setStatus("authenticated");
    return data.user;
  }, []);

  const logout = useCallback(() => {
    setExpired(false);
    clearSession();
  }, [clearSession]);

  const refreshUser = useCallback(async () => {
    const data = await authApi.me();
    setUser(data.user);
  }, []);

  const value = useMemo(() => {
    const permissions = new Set(user?.permissions || []);
    const can = (permission) => {
      if (!permission) return true;
      if (Array.isArray(permission)) return permission.every((code) => permissions.has(code));
      return permissions.has(permission);
    };
    const canAny = (list) => list.some((code) => permissions.has(code));
    return { user, status, expired, login, logout, refreshUser, can, canAny };
  }, [user, status, expired, login, logout, refreshUser]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth debe utilizarse dentro de AuthProvider");
  return context;
}

/** Renderiza a sus hijos solo si el usuario tiene el permiso (o todos los de una lista). */
export function Can({ permission, any, children, fallback = null }) {
  const { can, canAny } = useAuth();
  const allowed = any ? canAny(any) : can(permission);
  return allowed ? children : fallback;
}
