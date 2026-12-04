import { BarChart3, Boxes, Briefcase, ClipboardList, Cog, Drill, HardHat, LayoutDashboard, Wallet } from "lucide-react";

/**
 * Menú principal. Cada entrada declara el permiso real del backend que
 * requiere su endpoint principal; si el usuario no lo tiene, no se muestra.
 */
export const NAVIGATION = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, to: "/", permission: null },
  {
    id: "comercial", label: "Comercial", icon: Briefcase, items: [
      { to: "/comercial/clientes", label: "Clientes", permission: "customers.read" },
      { to: "/comercial/prospectos", label: "Prospectos", permission: "prospects.manage" },
      { to: "/comercial/servicios", label: "Catálogo de servicios", permission: "services.read" },
      { to: "/comercial/cotizaciones", label: "Cotizaciones", permission: "quotations.read" }
    ]
  },
  {
    id: "proyectos", label: "Proyectos", icon: ClipboardList, items: [
      { to: "/proyectos", label: "Proyectos y pozos", permission: "projects.read", end: true },
      { to: "/proyectos/contratos", label: "Contratos", permission: "projects.read" }
    ]
  },
  {
    id: "operaciones", label: "Operaciones", icon: Drill, items: [
      { to: "/operaciones/ordenes", label: "Órdenes de trabajo", permission: "operations.read" },
      { to: "/operaciones/bitacoras", label: "Bitácoras de perforación", permission: "drilling_logs.read" },
      { to: "/operaciones/incidentes", label: "Incidentes", permission: "drilling_logs.read" }
    ]
  },
  {
    id: "recursos", label: "Recursos", icon: HardHat, items: [
      { to: "/recursos/maquinaria", label: "Maquinaria", permission: "machinery.read" },
      { to: "/recursos/empleados", label: "Empleados", permission: "operations.read" }
    ]
  },
  {
    id: "inventario", label: "Inventario", icon: Boxes, items: [
      { to: "/inventario/productos", label: "Productos y existencias", permission: "inventory.stock.read" },
      { to: "/inventario/combustible", label: "Combustible", permission: "fuel.manage" },
      { to: "/inventario/fluidos", label: "Fluidos de perforación", permission: "fluids.manage" },
      { to: "/inventario/proveedores", label: "Proveedores", permission: "inventory.stock.read" }
    ]
  },
  {
    id: "finanzas", label: "Finanzas", icon: Wallet, items: [
      { to: "/finanzas", label: "Resumen financiero", permission: "finance.dashboard.read", end: true },
      { to: "/finanzas/cuentas-por-cobrar", label: "Cuentas por cobrar", permission: "finance.receivables.read" },
      { to: "/finanzas/cobros", label: "Cobros", permission: "finance.collections.read" },
      { to: "/finanzas/cuentas-por-pagar", label: "Cuentas por pagar", permission: "finance.payables.read" },
      { to: "/finanzas/flujo-de-efectivo", label: "Flujo de efectivo", permission: "finance.cashflow.read" },
      { to: "/finanzas/costos", label: "Costos por proyecto", permission: "finance.projects.read" },
      { to: "/finanzas/presupuestos", label: "Presupuestos", permission: "finance.projects.read" },
      { to: "/finanzas/facturacion", label: "Solicitudes de factura", permission: "finance.customer_invoices.read" }
    ]
  },
  {
    id: "reportes", label: "Reportes", icon: BarChart3, items: [
      { to: "/reportes/productividad", label: "Productividad", permission: "operations.read" },
      { to: "/reportes/rentabilidad", label: "Rentabilidad", permission: "finance.projects.read" }
    ]
  },
  {
    id: "configuracion", label: "Configuración", icon: Cog, items: [
      { to: "/configuracion/perfil", label: "Mi cuenta", permission: null },
      { to: "/configuracion/usuarios", label: "Usuarios y roles", permission: "users.manage" }
    ]
  }
];

/** Nombre de sección para la barra superior a partir de la ruta actual. */
export function sectionName(pathname) {
  let best = { label: "AquaControl 360", length: 0 };
  for (const group of NAVIGATION) {
    const entries = group.items ? group.items.map((item) => ({ ...item, group: group.label })) : [{ ...group, group: null }];
    for (const entry of entries) {
      const matches = entry.to === "/" ? pathname === "/" : pathname === entry.to || pathname.startsWith(`${entry.to}/`);
      if (matches && entry.to.length > best.length) {
        best = { label: entry.group ? `${entry.group} · ${entry.label}` : entry.label, length: entry.to.length };
      }
    }
  }
  if (pathname.startsWith("/pozos/")) return "Proyectos · Expediente de pozo";
  return best.label;
}
