import type { LedgerExpenseDto } from "../../src/data/api/ledgerReadContracts";

export const publicMcpResource = "https://mcp.xoery.art/mcp";

const isPaymentEvent = (type: unknown) =>
  type === "PAYMENT_RECORD_ADDED" || type === "PAYMENT_RECORD_SUPERSEDED";

function omitPaymentAuditReason<T extends { eventType: string; reason: string | null }>(event: T): T {
  return isPaymentEvent(event.eventType) ? { ...event, reason: null } : event;
}

export function projectPublicMcpLedgerExpense(expense: LedgerExpenseDto): LedgerExpenseDto {
  return {
    ...expense,
    auditEvents: expense.auditEvents.map(omitPaymentAuditReason),
    paymentRecords: expense.paymentRecords.map((record) => ({
      ...record,
      instrumentLabel: null,
      notes: null,
      ...(record.auditEvent && { auditEvent: omitPaymentAuditReason(record.auditEvent) }),
    })),
  };
}

export function projectPublicMcpPaymentResult(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(projectPublicMcpPaymentResult);
  if (value === null || typeof value !== "object") return value;
  const projected = Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, projectPublicMcpPaymentResult(field)]),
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
  // Expense payment writers copy the same note to the linked audit event.
  if (isPaymentEvent(projected.eventType) && "reason" in projected) projected.reason = null;
  return projected;
}
