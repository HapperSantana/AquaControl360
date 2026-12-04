/** Guarda eventos sensibles en audit_logs. Acepta pool o conexión transaccional. */
export async function writeAudit(executor, {
  userId = null,
  entityName,
  entityId = null,
  action,
  oldValues = null,
  newValues = null,
  ipAddress = null
}) {
  await executor.execute(
    `INSERT INTO audit_logs
      (user_id, entity_name, entity_id, action, old_values, new_values, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      entityName,
      entityId,
      action,
      oldValues === null ? null : JSON.stringify(oldValues),
      newValues === null ? null : JSON.stringify(newValues),
      ipAddress
    ]
  );
}
