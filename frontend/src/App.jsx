import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Compass } from "lucide-react";
import { ProtectedRoute, RequirePermission } from "./auth/guards.jsx";
import { AppLayout } from "./components/layout/AppLayout.jsx";
import { EmptyState, LinkButton, Loader } from "./components/ui/core.jsx";
import LoginPage from "./pages/LoginPage.jsx";

const DashboardPage = lazy(() => import("./pages/DashboardPage.jsx"));
const CustomersPage = lazy(() => import("./pages/commercial/CustomersPage.jsx"));
const CustomerDetailPage = lazy(() => import("./pages/commercial/CustomerDetailPage.jsx"));
const ProspectsPage = lazy(() => import("./pages/commercial/ProspectsPage.jsx"));
const ServicesPage = lazy(() => import("./pages/commercial/ServicesPage.jsx"));
const QuotationsPage = lazy(() => import("./pages/commercial/QuotationsPage.jsx"));
const QuotationFormPage = lazy(() => import("./pages/commercial/QuotationFormPage.jsx"));
const QuotationDetailPage = lazy(() => import("./pages/commercial/QuotationDetailPage.jsx"));
const ProjectsPage = lazy(() => import("./pages/projects/ProjectsPage.jsx"));
const ProjectDetailPage = lazy(() => import("./pages/projects/ProjectDetailPage.jsx"));
const ContractsPage = lazy(() => import("./pages/projects/ContractsPage.jsx"));
const WellDetailPage = lazy(() => import("./pages/projects/WellDetailPage.jsx"));
const WorkOrdersPage = lazy(() => import("./pages/operations/WorkOrdersPage.jsx"));
const DrillingLogsPage = lazy(() => import("./pages/operations/DrillingLogsPage.jsx"));
const IncidentsPage = lazy(() => import("./pages/operations/IncidentsPage.jsx"));
const MachineryPage = lazy(() => import("./pages/resources/MachineryPage.jsx"));
const EmployeesPage = lazy(() => import("./pages/resources/EmployeesPage.jsx"));
const ProductsPage = lazy(() => import("./pages/inventory/ProductsPage.jsx"));
const ProductKardexPage = lazy(() => import("./pages/inventory/ProductKardexPage.jsx"));
const FuelPage = lazy(() => import("./pages/inventory/FuelPage.jsx"));
const FluidsPage = lazy(() => import("./pages/inventory/FluidsPage.jsx"));
const SuppliersPage = lazy(() => import("./pages/inventory/SuppliersPage.jsx"));
const FinanceDashboardPage = lazy(() => import("./pages/finance/FinanceDashboardPage.jsx"));
const ReceivablesPage = lazy(() => import("./pages/finance/ReceivablesPage.jsx"));
const CollectionsPage = lazy(() => import("./pages/finance/CollectionsPage.jsx"));
const PayablesPage = lazy(() => import("./pages/finance/PayablesPage.jsx"));
const CashFlowPage = lazy(() => import("./pages/finance/CashFlowPage.jsx"));
const ProjectCostsPage = lazy(() => import("./pages/finance/ProjectCostsPage.jsx"));
const BudgetsPage = lazy(() => import("./pages/finance/BudgetsPage.jsx"));
const CustomerInvoicesPage = lazy(() => import("./pages/finance/CustomerInvoicesPage.jsx"));
const ProductivityReportPage = lazy(() => import("./pages/reports/ProductivityReportPage.jsx"));
const ProfitabilityReportPage = lazy(() => import("./pages/reports/ProfitabilityReportPage.jsx"));
const ProfilePage = lazy(() => import("./pages/settings/ProfilePage.jsx"));
const UsersPage = lazy(() => import("./pages/settings/UsersPage.jsx"));

const guarded = (permission, element) => <RequirePermission permission={permission}>{element}</RequirePermission>;

function NotFound() {
  return (
    <div className="card">
      <EmptyState icon={Compass} title="Página no encontrada" description="La dirección solicitada no existe en AquaControl 360." action={<LinkButton to="/">Volver al dashboard</LinkButton>} />
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route path="/" element={<Suspense fallback={<Loader />}><DashboardPage /></Suspense>} />
        <Route path="/*" element={(
          <Suspense fallback={<Loader />}>
            <Routes>
              <Route path="comercial/clientes" element={guarded("customers.read", <CustomersPage />)} />
              <Route path="comercial/clientes/:id" element={guarded("customers.read", <CustomerDetailPage />)} />
              <Route path="comercial/prospectos" element={guarded("prospects.manage", <ProspectsPage />)} />
              <Route path="comercial/servicios" element={guarded("services.read", <ServicesPage />)} />
              <Route path="comercial/cotizaciones" element={guarded("quotations.read", <QuotationsPage />)} />
              <Route path="comercial/cotizaciones/nueva" element={guarded("quotations.create", <QuotationFormPage />)} />
              <Route path="comercial/cotizaciones/:id" element={guarded("quotations.read", <QuotationDetailPage />)} />
              <Route path="comercial/cotizaciones/:id/editar" element={guarded("quotations.update", <QuotationFormPage />)} />
              <Route path="proyectos" element={guarded("projects.read", <ProjectsPage />)} />
              <Route path="proyectos/contratos" element={guarded("projects.read", <ContractsPage />)} />
              <Route path="proyectos/:id" element={guarded("projects.read", <ProjectDetailPage />)} />
              <Route path="pozos/:id" element={guarded("projects.read", <WellDetailPage />)} />
              <Route path="operaciones/ordenes" element={guarded("operations.read", <WorkOrdersPage />)} />
              <Route path="operaciones/bitacoras" element={guarded("drilling_logs.read", <DrillingLogsPage />)} />
              <Route path="operaciones/incidentes" element={guarded("drilling_logs.read", <IncidentsPage />)} />
              <Route path="recursos/maquinaria" element={guarded("machinery.read", <MachineryPage />)} />
              <Route path="recursos/empleados" element={guarded("operations.read", <EmployeesPage />)} />
              <Route path="inventario/productos" element={guarded("inventory.stock.read", <ProductsPage />)} />
              <Route path="inventario/productos/:id" element={guarded("inventory.stock.read", <ProductKardexPage />)} />
              <Route path="inventario/combustible" element={guarded("fuel.manage", <FuelPage />)} />
              <Route path="inventario/fluidos" element={guarded("fluids.manage", <FluidsPage />)} />
              <Route path="inventario/proveedores" element={guarded("inventory.stock.read", <SuppliersPage />)} />
              <Route path="finanzas" element={guarded("finance.dashboard.read", <FinanceDashboardPage />)} />
              <Route path="finanzas/cuentas-por-cobrar" element={guarded("finance.receivables.read", <ReceivablesPage />)} />
              <Route path="finanzas/cobros" element={guarded("finance.collections.read", <CollectionsPage />)} />
              <Route path="finanzas/cuentas-por-pagar" element={guarded("finance.payables.read", <PayablesPage />)} />
              <Route path="finanzas/flujo-de-efectivo" element={guarded("finance.cashflow.read", <CashFlowPage />)} />
              <Route path="finanzas/costos" element={guarded("finance.projects.read", <ProjectCostsPage />)} />
              <Route path="finanzas/presupuestos" element={guarded("finance.projects.read", <BudgetsPage />)} />
              <Route path="finanzas/facturacion" element={guarded("finance.customer_invoices.read", <CustomerInvoicesPage />)} />
              <Route path="reportes/productividad" element={guarded("operations.read", <ProductivityReportPage />)} />
              <Route path="reportes/rentabilidad" element={guarded("finance.projects.read", <ProfitabilityReportPage />)} />
              <Route path="configuracion/perfil" element={<ProfilePage />} />
              <Route path="configuracion/usuarios" element={guarded("users.manage", <UsersPage />)} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        )} />
      </Route>
    </Routes>
  );
}
