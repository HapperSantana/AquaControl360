/**
 * Consultas compartidas (React Query). Las claves agrupan por dominio para
 * poder invalidarlas tras cada operación.
 */
import { useQuery } from "@tanstack/react-query";
import { customersApi, financeApi, inventoryApi, operationsApi, projectsApi, servicesApi, usersApi } from "../api/services.js";
import { useAuth } from "../auth/AuthContext.jsx";

export const qk = {
  customers: ["customers"],
  prospects: ["prospects"],
  services: ["services"],
  quotations: ["quotations"],
  projects: ["projects"],
  project: (id) => ["projects", "detail", String(id)],
  wells: ["wells"],
  operations: (projectId) => ["operations", String(projectId)],
  machinery: ["machinery"],
  employees: ["employees"],
  inventory: ["inventory"],
  finance: ["finance"],
  users: ["users"]
};

const LONG = 5 * 60 * 1000;

/** Lista de proyectos para selectores (hasta 100, máximo permitido por la API). */
export function useProjectOptions(status) {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...qk.projects, "options", status || "ALL"],
    queryFn: () => projectsApi.list({ pageSize: 100, status }),
    select: (data) => data.projects,
    enabled: can("projects.read"),
    staleTime: 60 * 1000
  });
}

export function useCustomerOptions() {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...qk.customers, "options"],
    queryFn: () => customersApi.list({ pageSize: 100, isActive: "true" }),
    select: (data) => data.customers,
    enabled: can("customers.read"),
    staleTime: 60 * 1000
  });
}

export function useServiceOptions() {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...qk.services, "options"],
    queryFn: () => servicesApi.list({ pageSize: 100, isActive: "true" }),
    select: (data) => data.services,
    enabled: can("services.read"),
    staleTime: LONG
  });
}

export function useMachinery() {
  const { can } = useAuth();
  return useQuery({ queryKey: qk.machinery, queryFn: operationsApi.machinery, select: (d) => d.machinery, enabled: can("machinery.read") });
}

export function useEmployees(all = false) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.employees, all ? "all" : "active"], queryFn: () => operationsApi.employees(all), select: (d) => d.employees, enabled: can("operations.read") });
}

export function useDrillingMethods() {
  const { can } = useAuth();
  return useQuery({ queryKey: ["drilling-methods"], queryFn: operationsApi.drillingMethods, select: (d) => d.methods, enabled: can("operations.read"), staleTime: LONG });
}

export function useSuppliers() {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.inventory, "suppliers"], queryFn: inventoryApi.suppliers, select: (d) => d.suppliers, enabled: can("inventory.stock.read") });
}

/** Productos activos con existencia (endpoint de operaciones, permiso inventory.read). */
export function useOperationalProducts(type) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.inventory, "operational", type || "ALL"], queryFn: () => operationsApi.inventoryProducts(type), select: (d) => d.products, enabled: can("inventory.read") });
}

export function useProject(projectId) {
  return useQuery({ queryKey: qk.project(projectId), queryFn: () => projectsApi.get(projectId), select: (d) => d.project, enabled: Boolean(projectId) });
}

export function useWorkOrders(projectId) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.operations(projectId), "work-orders"], queryFn: () => operationsApi.workOrders(projectId), select: (d) => d.workOrders, enabled: Boolean(projectId) && can("operations.read") });
}

export function useAssignments(projectId) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.operations(projectId), "assignments"], queryFn: () => operationsApi.assignments(projectId), enabled: Boolean(projectId) && can("operations.read") });
}

export function useDrillingLogs(projectId) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.operations(projectId), "drilling-logs"], queryFn: () => operationsApi.drillingLogs(projectId), select: (d) => d.drillingLogs, enabled: Boolean(projectId) && can("drilling_logs.read") });
}

export function useProjectWells(projectId) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.projects, "wells", String(projectId)], queryFn: () => projectsApi.wells(projectId), select: (d) => d.wells, enabled: Boolean(projectId) && can("projects.read") });
}

export function useFinanceSummary(projectId) {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.finance, "summary", String(projectId)], queryFn: () => financeApi.projectSummary(projectId), enabled: Boolean(projectId) && can("finance.projects.read") });
}

export function useRoles() {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.users, "roles"], queryFn: usersApi.roles, select: (d) => d.roles, enabled: can("users.manage") });
}

/** Responsables: GET /users requiere users.manage; sin ese permiso el campo se omite. */
export function useManagerOptions() {
  const { can } = useAuth();
  return useQuery({ queryKey: [...qk.users, "list"], queryFn: usersApi.list, select: (d) => d.users.filter((u) => u.is_active), enabled: can("users.manage") });
}
