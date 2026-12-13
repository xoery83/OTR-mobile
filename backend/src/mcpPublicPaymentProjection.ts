import type { LedgerExpenseDto } from "../../src/data/api/ledgerReadContracts";
import type {
  PersonalSettlementPaymentDto,
  PersonalSettlementPaymentFxProjectionDto,
} from "../../src/data/api/ledgerSettlementContracts";
import {
  publicPersonalPaymentSnapshotKeys,
  type PersonalPaymentAuditEvent,
} from "../../src/data/api/personalPaymentAuditContracts";

export { publicMcpResource } from "./mcpIssuer/publicBinding.mjs";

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

// This backend uses Node 24. Keep PostgreSQL numeric tokens out of JS Number serialization.
const parseWithSource = JSON.parse as (
  text: string,
  reviver: (key: string, value: unknown, context: { source: string }) => unknown,
) => Record<string, unknown>;
const rawJson = (JSON as JSON & { rawJSON: (text: string) => unknown }).rawJSON;

export function projectPublicMcpPersonalPaymentAudit(event: PersonalPaymentAuditEvent) {
  const { actorUserId: _accountId, recordSnapshotJson, ...facts } = event;
  const snapshot = parseWithSource(recordSnapshotJson, (_key, value, context) =>
    typeof value === "number" ? rawJson(context.source) : value);
  const visibleSnapshot = Object.fromEntries(
    publicPersonalPaymentSnapshotKeys
      .filter((key) => Object.hasOwn(snapshot, key))
      .map((key) => [key, snapshot[key]]),
  );
  return { ...facts, reason: null, recordSnapshotJson: JSON.stringify(visibleSnapshot) };
}

export function projectPublicMcpPersonalPaymentRecord(record: PersonalSettlementPaymentDto) {
  const {
    ownerUserId: _account,
    note: _note,
    referenceSource: _referenceSource,
    referenceProvenance: _provenance,
    ...visible
  } = record;
  return visible;
}

export function projectPublicMcpPersonalPaymentFx(
  projection: PersonalSettlementPaymentFxProjectionDto,
) {
  const { providerReference: _providerReference, sourceReference: _sourceReference, ...visible } = projection;
  return visible;
}
