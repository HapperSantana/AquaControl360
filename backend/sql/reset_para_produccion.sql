-- =============================================================================
-- AquaControl 360 — Limpieza de datos de prueba para salida a producción
-- Base de datos: aquacontrol360_soilmex (MySQL 8)
--
-- ⚠ IRREVERSIBLE. TRUNCATE no se puede deshacer con ROLLBACK.
--   1) Detén el backend (npm run dev).
--   2) Respalda antes de ejecutar, por ejemplo:
--        mysqldump -h <host> -u <usuario> -p --routines --single-transaction \
--          aquacontrol360_soilmex > respaldo_antes_de_produccion.sql
--      (o Workbench: Server > Data Export).
--   3) En MySQL Workbench selecciona la base como predeterminada (doble clic en
--      el esquema: local = aquacontrol360_soilmex; en Clever Cloud el nombre lo
--      asigna la plataforma, es el valor de MYSQL_ADDON_DB) y ejecuta el script
--      completo. Deja activa la opción "Stop Script Execution on Errors".
--
-- SE CONSERVA (configuración):
--   users, roles, permissions, role_permissions   -> acceso y administrador
--   cost_categories, drilling_methods            -> catálogos del sistema
--   service_catalog (solo los servicios base, sin los de prueba E2E-)
--
-- SE VACÍA (y reinicia AUTO_INCREMENT, por lo que los folios PRJ-, COT-,
-- CON-, EST-, OT- vuelven a empezar en 000001):
--   clientes, prospectos, cotizaciones, proyectos, pozos, estudios,
--   operaciones, inventario, proveedores, maquinaria, empleados,
--   mantenimiento, pre-nómina, finanzas y bitácora de auditoría.
-- =============================================================================

-- Verificación previa: falla (y detiene el script) si no hay una base
-- seleccionada o si no es una base de AquaControl 360.
SELECT DATABASE() AS base_a_limpiar,
       (SELECT COUNT(*) FROM service_catalog) AS servicios,
       (SELECT COUNT(*) FROM project_cost_entries) AS costos;

SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------------------------------------------- CRM y comercial
TRUNCATE TABLE customer_activities;
TRUNCATE TABLE customer_contacts;
TRUNCATE TABLE prospects;
TRUNCATE TABLE quotation_items;
TRUNCATE TABLE quotations;
TRUNCATE TABLE service_rates;
TRUNCATE TABLE customers;

-- ---------------------------------------------------------------- Proyectos y pozos
TRUNCATE TABLE project_contracts;
TRUNCATE TABLE work_orders;
TRUNCATE TABLE wells;
TRUNCATE TABLE projects;
TRUNCATE TABLE documents;

-- ---------------------------------------------------------------- Estudios geofísicos
TRUNCATE TABLE study_images;
TRUNCATE TABLE study_points;
TRUNCATE TABLE study_visits;
TRUNCATE TABLE study_reports;
TRUNCATE TABLE localization_studies;

-- ---------------------------------------------------------------- Operaciones y perforación
TRUNCATE TABLE drilling_incidents;
TRUNCATE TABLE drilling_logs;
TRUNCATE TABLE machinery_assignments;
TRUNCATE TABLE employee_assignments;
TRUNCATE TABLE attendance;
TRUNCATE TABLE fuel_issues;
TRUNCATE TABLE fluid_applications;
TRUNCATE TABLE machinery;
TRUNCATE TABLE environmental_records;
TRUNCATE TABLE waste_records;

-- ---------------------------------------------------------------- Construcción, aforo y equipamiento del pozo
TRUNCATE TABLE well_casing_sections;
TRUNCATE TABLE gravel_filter_installations;
TRUNCATE TABLE well_casing_designs;
TRUNCATE TABLE well_cleaning_services;
TRUNCATE TABLE pumping_test_readings;
TRUNCATE TABLE pumping_test_interruptions;
TRUNCATE TABLE production_estimates;
TRUNCATE TABLE pumping_tests;
TRUNCATE TABLE measurement_instruments;
TRUNCATE TABLE pump_installations;
TRUNCATE TABLE pump_catalog;
TRUNCATE TABLE solar_components;
TRUNCATE TABLE solar_systems;
TRUNCATE TABLE water_meter_readings;
TRUNCATE TABLE water_meters;

-- ---------------------------------------------------------------- Inventario y proveedores
TRUNCATE TABLE inventory_movements;
TRUNCATE TABLE inventory_products;
TRUNCATE TABLE suppliers;

-- ---------------------------------------------------------------- Mantenimiento
TRUNCATE TABLE maintenance_cost_items;
TRUNCATE TABLE maintenance_tasks;
TRUNCATE TABLE maintenance_orders;

-- ---------------------------------------------------------------- Personal y pre-nómina
TRUNCATE TABLE labor_cost_allocations;
TRUNCATE TABLE payroll_details;
TRUNCATE TABLE payroll_periods;
-- Ningún usuario debe quedar ligado a un empleado eliminado.
UPDATE users SET employee_id = NULL WHERE employee_id IS NOT NULL;
TRUNCATE TABLE employees;

-- ---------------------------------------------------------------- Finanzas
TRUNCATE TABLE customer_invoices;
TRUNCATE TABLE customer_payment_allocations;
TRUNCATE TABLE customer_payments;
TRUNCATE TABLE customer_receivables;
TRUNCATE TABLE supplier_invoice_payments;
TRUNCATE TABLE supplier_invoice_lines;
TRUNCATE TABLE supplier_invoices;
TRUNCATE TABLE manual_expense_payments;
TRUNCATE TABLE manual_expenses;
TRUNCATE TABLE project_budget_lines;
TRUNCATE TABLE project_budgets;
TRUNCATE TABLE project_cost_entries;

-- ---------------------------------------------------------------- Auditoría
TRUNCATE TABLE audit_logs;

-- ---------------------------------------------------------------- Catálogo de servicios
-- Se conservan los servicios base; se eliminan los creados por las pruebas E2E.
DELETE FROM service_catalog WHERE code LIKE 'E2E-%';
SET @next_service_id = (SELECT COALESCE(MAX(id), 0) + 1 FROM service_catalog);
SET @sql = CONCAT('ALTER TABLE service_catalog AUTO_INCREMENT = ', @next_service_id);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET FOREIGN_KEY_CHECKS = 1;

-- =============================================================================
-- Verificación: todas las tablas deben quedar en 0 salvo las de configuración.
-- =============================================================================
SELECT 'users' AS tabla, COUNT(*) AS registros FROM users
UNION ALL SELECT 'roles', COUNT(*) FROM roles
UNION ALL SELECT 'permissions', COUNT(*) FROM permissions
UNION ALL SELECT 'role_permissions', COUNT(*) FROM role_permissions
UNION ALL SELECT 'cost_categories', COUNT(*) FROM cost_categories
UNION ALL SELECT 'drilling_methods', COUNT(*) FROM drilling_methods
UNION ALL SELECT 'service_catalog', COUNT(*) FROM service_catalog
UNION ALL SELECT 'customers', COUNT(*) FROM customers
UNION ALL SELECT 'projects', COUNT(*) FROM projects
UNION ALL SELECT 'employees', COUNT(*) FROM employees
UNION ALL SELECT 'inventory_movements', COUNT(*) FROM inventory_movements
UNION ALL SELECT 'project_cost_entries', COUNT(*) FROM project_cost_entries
UNION ALL SELECT 'payroll_periods', COUNT(*) FROM payroll_periods
UNION ALL SELECT 'audit_logs', COUNT(*) FROM audit_logs;
