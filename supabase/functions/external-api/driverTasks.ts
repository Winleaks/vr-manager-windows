import { ExternalApiRequestError, requireUuid } from "../_shared/external-api-security.ts";

// Authorize before any idempotency lookup. Snapshots contain personal and financial
// data and must never enter the external API response replay table.
export function validateDriverTasks(
  payload: Record<string, unknown>,
  credentialId: string,
  writerId: string | undefined,
): boolean {
  if (!writerId || credentialId !== writerId) {
    throw new ExternalApiRequestError(403, "tasks_writer_denied", "Writer neautorizat.");
  }
  requireUuid(payload.source_id, "source_id");
  const command = payload.command as Record<string, unknown> | undefined;
  if (command?.action === "snapshot") return false;
  if (typeof command?.action !== "string" ||
    !["create", "edit", "rule_edit", "cancel", "close", "reschedule", "toggle"].includes(command.action)) {
    throw new ExternalApiRequestError(400, "tasks_invalid", "Comanda pentru șoferi este invalidă.");
  }
  requireUuid(command.operation_id, "operation_id");
  return true;
}

export function ensureDriverTasksSuccess(error: {code: string} | null) {
  if (!error) return;
  if (error.code === "42501") {
    throw new ExternalApiRequestError(403, "tasks_writer_denied", "Writer neautorizat.");
  }
  if (["PT409", "23505"].includes(error.code)) {
    throw new ExternalApiRequestError(409, "tasks_conflict", "Verifică lista actualizată. Cererea există deja, a fost modificată sau funcția este suspendată.");
  }
  if (error.code.startsWith("22") || error.code.startsWith("23")) {
    throw new ExternalApiRequestError(400, "tasks_invalid", "Verifică destinatarii, data, suma și textul cererii.");
  }
  throw new Error("database_operation_failed");
}
