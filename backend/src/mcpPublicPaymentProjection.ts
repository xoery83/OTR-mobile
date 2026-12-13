import type { LedgerExpenseDto } from "../../src/data/api/ledgerReadContracts";

export const publicMcpResource = "https://mcp.xoery.art/mcp";

const isPaymentEvent = (type: unknown) =>
  type === "PAYMENT_RECORD_ADDED" || type === "PAYMENT_RECORD_SUPERSEDED";

function projectExpenseAuditEvent<T extends { eventType: string; actorUserId: string | null; reason: string | null }>(event: T): T {
  return { ...event, actorUserId: null, reason: isPaymentEvent(event.eventType) ? null : event.reason };
}

export function projectPublicMcpLedgerExpense(expense: LedgerExpenseDto): LedgerExpenseDto {
  return {
    ...expense,
    auditEvents: expense.auditEvents.map(projectExpenseAuditEvent),
    paymentRecords: expense.paymentRecords.map((record) => ({
      ...record,
      instrumentLabel: null,
      notes: null,
      ...(record.auditEvent && { auditEvent: projectExpenseAuditEvent(record.auditEvent) }),
    })),
  };
}

export function projectPublicMcpLedgerResult(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(projectPublicMcpLedgerResult);
  if (value === null || typeof value !== "object") return value;
  const projected = Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, projectPublicMcpLedgerResult(field)]),
  );
  // Both amount slots and the previous-record link distinguish Expense payment records.
  if (
    "instrumentLabel" in value &&
    "authorization" in value &&
    "posted" in value &&
    "supersedesPaymentRecordId" in value
  ) {
    projected.instrumentLabel = null;
    projected.notes = null;
  }
  // Expense events keep the trip member reference as their visible attribution.
  if ("expenseId" in projected && "actorMemberId" in projected &&
      "actorUserId" in projected && "changedGroups" in projected &&
      typeof projected.eventType === "string") projected.actorUserId = null;
  // Expense payment writers copy the same note to the linked audit event.
  if (isPaymentEvent(projected.eventType) && "reason" in projected) projected.reason = null;
  return projected;
}
