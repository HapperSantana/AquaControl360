/**
 * Capa de servicios: cada función corresponde a un endpoint real del backend
 * (ver backend/src/routes). No se agregan rutas ni propiedades inexistentes.
 */
import { api } from "./client.js";

export const authApi = {
  login: (email, password) => api.post("/auth/login", { email, password }, { auth: false }),
  me: () => api.get("/auth/me"),
  changePassword: (body) => api.patch("/auth/change-password", body)
};

export const healthApi = {
  check: () => api.get("/health", undefined, { auth: false })
};

export const usersApi = {
  list: () => api.get("/users"),
  create: (body) => api.post("/users", body),
  changeRole: (id, roleId) => api.patch(`/users/${id}/role`, { roleId }),
  changeStatus: (id, isActive) => api.patch(`/users/${id}/status`, { isActive }),
  roles: () => api.get("/roles"),
  permissions: () => api.get("/roles/permissions"),
  rolePermissions: (id) => api.get(`/roles/${id}/permissions`)
};

export const customersApi = {
  list: (query) => api.get("/customers", query),
  get: (id) => api.get(`/customers/${id}`),
  create: (body) => api.post("/customers", body),
  update: (id, body) => api.patch(`/customers/${id}`, body),
  setStatus: (id, isActive) => api.patch(`/customers/${id}/status`, { isActive }),
  addContact: (id, body) => api.post(`/customers/${id}/contacts`, body),
  updateContact: (id, contactId, body) => api.patch(`/customers/${id}/contacts/${contactId}`, body),
  deleteContact: (id, contactId) => api.delete(`/customers/${id}/contacts/${contactId}`)
};

export const prospectsApi = {
  list: (query) => api.get("/prospects", query),
  get: (id) => api.get(`/prospects/${id}`),
  create: (body) => api.post("/prospects", body),
  update: (id, body) => api.patch(`/prospects/${id}`, body),
  convert: (id, body) => api.post(`/prospects/${id}/convert`, body)
};

export const servicesApi = {
  list: (query) => api.get("/services", query),
  get: (id) => api.get(`/services/${id}`),
  rates: (id, asOf) => api.get(`/services/${id}/rates`, { asOf }),
  create: (body) => api.post("/services", body),
  update: (id, body) => api.patch(`/services/${id}`, body),
  setStatus: (id, isActive) => api.patch(`/services/${id}/status`, { isActive }),
  addRate: (id, body) => api.post(`/services/${id}/rates`, body)
};

export const quotationsApi = {
  list: (query) => api.get("/quotations", query),
  get: (id) => api.get(`/quotations/${id}`),
  create: (body) => api.post("/quotations", body),
  update: (id, body) => api.put(`/quotations/${id}`, body),
  setStatus: (id, status) => api.patch(`/quotations/${id}/status`, { status })
};

export const projectsApi = {
  list: (query) => api.get("/projects", query),
  get: (id) => api.get(`/projects/${id}`),
  create: (body) => api.post("/projects", body),
  fromQuotation: (quotationId, body) => api.post(`/projects/from-quotation/${quotationId}`, body),
  update: (id, body) => api.patch(`/projects/${id}`, body),
  setStatus: (id, status) => api.patch(`/projects/${id}/status`, { status }),
  wells: (id, status) => api.get(`/projects/${id}/wells`, { status }),
  createWell: (id, body) => api.post(`/projects/${id}/wells`, body),
  startDrilling: (projectId, wellId) => api.patch(`/projects/${projectId}/wells/${wellId}/status`, { status: "DRILLING" })
};

export const wellsApi = {
  get: (id) => api.get(`/wells/${id}`),
  update: (id, body) => api.patch(`/wells/${id}`, body),
  setStatus: (id, status) => api.patch(`/wells/${id}/status`, { status })
};

export const operationsApi = {
  machinery: () => api.get("/operations/machinery"),
  createMachinery: (body) => api.post("/operations/machinery", body),
  updateMachinery: (id, body) => api.patch(`/operations/machinery/${id}`, body),
  drillingMethods: () => api.get("/operations/drilling-methods"),
  employees: (all = false) => api.get("/operations/employees", all ? { status: "ALL" } : undefined),
  createEmployee: (body) => api.post("/operations/employees", body),
  updateEmployee: (id, body) => api.patch(`/operations/employees/${id}`, body),

  workOrders: (projectId) => api.get(`/operations/projects/${projectId}/work-orders`),
  createWorkOrder: (projectId, body) => api.post(`/operations/projects/${projectId}/work-orders`, body),
  setWorkOrderStatus: (id, status) => api.patch(`/operations/work-orders/${id}/status`, { status }),
  assignWorkOrderWell: (id, wellId) => api.patch(`/operations/work-orders/${id}/well`, { wellId }),

  assignments: (projectId) => api.get(`/operations/projects/${projectId}/assignments`),
  assignMachinery: (projectId, body) => api.post(`/operations/projects/${projectId}/machinery-assignments`, body),
  releaseMachinery: (assignmentId, body) => api.patch(`/operations/machinery-assignments/${assignmentId}/release`, body),
  assignEmployee: (projectId, body) => api.post(`/operations/projects/${projectId}/employee-assignments`, body),
  closeEmployeeAssignment: (assignmentId, endDate) => api.patch(`/operations/employee-assignments/${assignmentId}/close`, { endDate }),

  drillingLogs: (projectId) => api.get(`/operations/projects/${projectId}/drilling-logs`),
  createDrillingLog: (projectId, body) => api.post(`/operations/projects/${projectId}/drilling-logs`, body),
  incidents: (logId) => api.get(`/operations/drilling-logs/${logId}/incidents`),
  createIncident: (logId, body) => api.post(`/operations/drilling-logs/${logId}/incidents`, body),

  inventoryProducts: (type) => api.get("/operations/inventory/products", { type }),
  createProduct: (body) => api.post("/operations/inventory/products", body),
  receipt: (body) => api.post("/operations/inventory/receipts", body),
  fuelIssue: (projectId, body) => api.post(`/operations/projects/${projectId}/fuel-issues`, body),
  fluidApplication: (projectId, body) => api.post(`/operations/projects/${projectId}/fluid-applications`, body),
  consumptions: (projectId) => api.get(`/operations/projects/${projectId}/inventory-consumptions`),

  attendance: (projectId, query) => api.get(`/operations/projects/${projectId}/attendance`, query),
  createAttendance: (projectId, body) => api.post(`/operations/projects/${projectId}/attendance`, body),

  summary: (projectId) => api.get(`/operations/projects/${projectId}/summary`),
  productivity: (projectId) => api.get(`/operations/projects/${projectId}/productivity`)
};

export const inventoryApi = {
  products: (query) => api.get("/inventory/products", query),
  lowStock: () => api.get("/inventory/products/low-stock"),
  movements: (id) => api.get(`/inventory/products/${id}/movements`),
  updateProduct: (id, body) => api.patch(`/inventory/products/${id}`, body),
  adjustment: (body) => api.post("/inventory/adjustments", body),
  suppliers: () => api.get("/inventory/suppliers"),
  createSupplier: (body) => api.post("/inventory/suppliers", body),
  updateSupplier: (id, body) => api.patch(`/inventory/suppliers/${id}`, body)
};

export const financeApi = {
  dashboard: (query) => api.get("/finance/dashboard", query),
  projectSummary: (projectId) => api.get(`/finance/projects/${projectId}/summary`),
  projectCosts: (projectId, query) => api.get(`/finance/projects/${projectId}/costs`, query),
  createCost: (projectId, body) => api.post(`/finance/projects/${projectId}/costs`, body),
  projectExpenses: (projectId) => api.get(`/finance/projects/${projectId}/expenses`),
  payManualExpense: (id, body) => api.post(`/finance/manual-expenses/${id}/payments`, body),

  budgets: (projectId) => api.get(`/finance/projects/${projectId}/budgets`),
  budget: (id) => api.get(`/finance/budgets/${id}`),
  createBudget: (projectId, body) => api.post(`/finance/projects/${projectId}/budgets`, body),
  updateBudget: (id, body) => api.put(`/finance/budgets/${id}`, body),
  approveBudget: (id) => api.patch(`/finance/budgets/${id}/status`, { status: "APPROVED" }),

  payables: (query) => api.get("/finance/payables/invoices", query),
  payable: (id) => api.get(`/finance/payables/invoices/${id}`),
  createPayable: (body) => api.post("/finance/payables/invoices", body),
  payPayable: (id, body) => api.post(`/finance/payables/invoices/${id}/payments`, body),

  receivables: (query) => api.get("/finance/receivables", query),
  createReceivable: (body) => api.post("/finance/receivables", body),
  customerPayments: (query) => api.get("/finance/customer-payments", query),
  createCustomerPayment: (body) => api.post("/finance/customer-payments", body),
  allocatePayment: (id, body) => api.post(`/finance/customer-payments/${id}/allocations`, body),

  customerInvoices: (query) => api.get("/finance/customer-invoices", query),
  createCustomerInvoice: (body) => api.post("/finance/customer-invoices", body),
  setCustomerInvoiceStatus: (id, body) => api.patch(`/finance/customer-invoices/${id}/status`, body),

  cashFlow: (query) => api.get("/finance/cash-flow", query)
};
