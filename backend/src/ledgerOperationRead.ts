import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { coreUuid, coreHash } from "../../src/domain/trip/tripCoreV2";
import {
  ledgerExpenseMutationResponseSchema,
  ledgerPaymentRecordMutationResponseSchema,
  expenseConflictChainResolutionResponseSchema,
  expenseOperationReceiptSchema,
  expenseTypedConflictResponseSchema,
} from "../../src/data/api/ledgerMutationContracts";
import { ledgerExpenseSchema } from "../../src/data/api/ledgerReadContracts";
import {
  personalSettlementPaymentMutationResponseSchema,
  personalSettlementPaymentOperationResultSchema,
  type PersonalSettlementPaymentDto,
} from "../../src/data/api/ledgerSettlementContracts";
import { journeyCurrencyCommitSchema } from "../../src/data/api/ledgerCurrencyContracts";
import type { DevBackendGateway } from "./app";
export const ledgerOperationQuerySchema = z
  .strictObject({
    kind: z.enum([
      "EXPENSE",
      "VALUATION",
      "EXPENSE_PAYMENT_RECORD",
      "CURRENCY",
      "EXPENSE_RESOLUTION",
      "PERSONAL_PAYMENT",
    ]),
    targetId: coreUuid.optional(),
    exactKey: z.literal("1").optional(),
  })
  .refine(
    (query) =>
      (query.kind !== "PERSONAL_PAYMENT" || query.targetId !== undefined) &&
      (!query.exactKey ||
        ["PERSONAL_PAYMENT", "EXPENSE", "VALUATION"].includes(query.kind) ||
        (query.kind === "EXPENSE_RESOLUTION" && query.targetId !== undefined)),
  );
export type LedgerOperationQuery = z.infer<typeof ledgerOperationQuerySchema>;
const commands = {
  EXPENSE: [
    "EXPENSE_COMMAND_V2",
    "CREATE_EXPENSE",
    "UPDATE_EXPENSE",
    "DELETE_EXPENSE",
    "RESTORE_EXPENSE",
  ],
  VALUATION: ["EXPENSE_COMMAND_V2", "APPLY_VALUATION"],
  EXPENSE_PAYMENT_RECORD: ["ADD_PAYMENT_RECORD"],
  PERSONAL_PAYMENT: [
    "CREATE_PERSONAL_SETTLEMENT_PAYMENT",
    "UPDATE_PERSONAL_SETTLEMENT_PAYMENT",
    "DELETE_PERSONAL_SETTLEMENT_PAYMENT",
  ],
  CURRENCY: ["CHANGE_JOURNEY_CURRENCY"],
  EXPENSE_RESOLUTION: ["RESOLVE_EXPENSE_CHAIN_V2", "RESOLVE_EXPENSE_CONFLICT"],
} as const;
const rowSchema = z.strictObject({
  id: coreUuid,
  actor_user_id: coreUuid,
  journey_id: coreUuid,
  command_type: z.string(),
  idempotency_key: z.string(),
  payload_hash: coreHash,
  response_status: z.number().int().nullable(),
  response_body: z.unknown(),
  completed_at: z.string().nullable(),
  resolved_receipt: ledgerExpenseMutationResponseSchema.optional(),
  restricted: z.boolean().optional(),
});
export type LedgerOperationRow = z.infer<typeof rowSchema>;
export async function restrictedLedgerReceipts(
  service: SupabaseClient,
  trip: string,
  receiptIds: string[],
  includeResolutionReceipts = false,
): Promise<Set<string>> {
  if (!receiptIds.length) return new Set();
  // A pre-erasure database can serve the original receipts without installing
  // the hold registry. After the first erasure marker, failure closes access.
  const barrier = await service
    .from("ledger_changes")
    .select("sequence")
    .eq("journey_id", trip)
    .eq("entity_type", "ACCOUNT_ERASURE")
    .limit(1);
  if (barrier.error || !Array.isArray(barrier.data))
    throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
  if (!barrier.data.length) return new Set();
  const candidates = new Set(receiptIds);
  if (includeResolutionReceipts) {
    const links = await service
      .from("expense_conflict_outcomes_v2")
      .select("conflict_id,resolution_key_id", { count: "exact" })
      .in("conflict_id", receiptIds);
    if (links.error || !Array.isArray(links.data) || links.count !== links.data.length)
      throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
    for (const link of links.data) {
      if (!receiptIds.includes(coreUuid.parse(link.conflict_id)))
        throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
      candidates.add(coreUuid.parse(link.resolution_key_id));
    }
  }
  const holds = await service
    .from("otr_account_deletion_ledger_receipt_holds")
    .select("receipt_id", { count: "exact" })
    .eq("trip_id", trip)
    .in("receipt_id", [...candidates]);
  if (holds.error || !Array.isArray(holds.data) || holds.count !== holds.data.length)
    throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
  const heldIds = holds.data.map((hold) => coreUuid.parse(hold.receipt_id));
  if (heldIds.some((receiptId) => !candidates.has(receiptId)))
    throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
  return new Set(heldIds);
}

export async function readLedgerOperationJournal(
  service: SupabaseClient,
  actor: string,
  trip: string,
  operation: string,
  query: LedgerOperationQuery,
) {
  const fields = [
    "idempotency_key",
    ...(query.exactKey
      ? []
      : query.kind === "EXPENSE_RESOLUTION"
        ? ["response_body->resolutionReceipt->>operationId"]
        : query.kind === "EXPENSE" || query.kind === "VALUATION"
          ? ["response_body->receipt->>operationId", "response_body->error->>commandId"]
          : []),
  ];
  const commandTypes =
    query.exactKey && ["EXPENSE", "VALUATION"].includes(query.kind)
      ? [...commands.EXPENSE, "APPLY_VALUATION"]
      : [...commands[query.kind]];
  const rows = new Map<string, LedgerOperationRow>();
  for (const field of fields) {
    const result = await service
      .from("ledger_idempotency_keys")
      .select(
        "id,actor_user_id,journey_id,command_type,idempotency_key,payload_hash,response_status,response_body,completed_at",
      )
      .eq("actor_user_id", actor)
      .eq("journey_id", trip)
      .in("command_type", commandTypes)
      .eq(field, operation)
      .limit(101);
    if (result.error || !result.data)
      throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
    if (result.data.length > 100) throw new Error("LEDGER_OPERATION_READ_RESOURCE_LIMIT");
    for (const value of result.data) {
      const row = rowSchema.parse(value);
      if (row.actor_user_id !== actor || row.journey_id !== trip)
        throw new Error("RESULT_MISMATCH");
      rows.set(row.id, row);
    }
  }
  const resolutionIds = new Map<string, string>();
  // Existing immutable conflict outcomes, not a new operation state machine.
  for (const row of rows.values()) {
    if (
      row.response_status !== 409 ||
      ![
        "EXPENSE_COMMAND_V2",
        "UPDATE_EXPENSE",
        "DELETE_EXPENSE",
        "RESTORE_EXPENSE",
        "APPLY_VALUATION",
      ].includes(row.command_type)
    )
      continue;
    const closed = await service
      .from("expense_conflict_outcomes_v2")
      .select("resolution_key_id,lifecycle,resulting_revision,operation_receipt")
      .eq("conflict_id", row.id)
      .maybeSingle();
    if (closed.error) throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
    if (!closed.data) continue;
    resolutionIds.set(row.id, coreUuid.parse(closed.data.resolution_key_id));
    const resolution = await service
      .from("ledger_idempotency_keys")
      .select("journey_id,response_status,response_body")
      .eq("id", closed.data.resolution_key_id)
      .eq("journey_id", trip)
      .eq("command_type", "RESOLVE_EXPENSE_CHAIN_V2")
      .maybeSingle();
    if (resolution.error || !resolution.data || resolution.data.response_status !== 200)
      throw new Error("LEDGER_OPERATION_READ_UNAVAILABLE");
    const receipt = expenseOperationReceiptSchema.parse(closed.data.operation_receipt),
      canonical = ledgerExpenseSchema.parse(
        (resolution.data.response_body as { canonical?: unknown })?.canonical,
      );
    const original = (
      row.response_body as { error?: { commandId?: string; expenseId?: string } } | null
    )?.error;
    if (
      receipt.operationId !== (original?.commandId ?? row.idempotency_key) ||
      receipt.idempotencyKey !== row.idempotency_key ||
      receipt.expenseId !== canonical.id ||
      original?.expenseId !== canonical.id ||
      canonical.journeyId !== trip ||
      receipt.canonicalRevision !== canonical.revision ||
      closed.data.resulting_revision !== canonical.revision
    )
      throw new Error("RESULT_MISMATCH");
    row.resolved_receipt = ledgerExpenseMutationResponseSchema.parse({
      receipt,
      entity: canonical,
      serverId: canonical.id,
      revision: canonical.revision,
      updatedAt: canonical.updatedAt,
      idempotentReplay: false,
    });
  }
  const referencedReceipts = [...new Set([...rows.keys(), ...resolutionIds.values()])];
  const holds = await restrictedLedgerReceipts(service, trip, referencedReceipts);
  for (const row of rows.values()) {
    const resolutionId = resolutionIds.get(row.id);
    if (holds.has(row.id) || (resolutionId && holds.has(resolutionId)))
      row.restricted = true;
  }
  // Typed valuation shares its original Expense journal but has a distinct intent kind.
  return [...rows.values()].filter(
    (row) =>
      query.exactKey ||
      row.command_type !== "EXPENSE_COMMAND_V2" ||
      query.kind !== "VALUATION" ||
      (
        row.response_body as {
          receipt?: { commandType?: string };
          error?: { commandType?: string };
        } | null
      )?.receipt?.commandType === "APPLY_VALUATION" ||
      (row.response_body as { error?: { commandType?: string } } | null)?.error
        ?.commandType === "APPLY_VALUATION",
  );
}
const receiptSchemas = {
  EXPENSE: ledgerExpenseMutationResponseSchema,
  VALUATION: ledgerExpenseMutationResponseSchema,
  EXPENSE_PAYMENT_RECORD: ledgerPaymentRecordMutationResponseSchema,
  CURRENCY: journeyCurrencyCommitSchema,
  EXPENSE_RESOLUTION: expenseConflictChainResolutionResponseSchema,
  PERSONAL_PAYMENT: personalSettlementPaymentMutationResponseSchema,
};
export const rejectedLedgerReceiptSchema = z.strictObject({
  responseStatus: z.literal(409),
  responseBody: expenseTypedConflictResponseSchema
    .extend({
      error: expenseTypedConflictResponseSchema.shape.error
        .extend({
          message: z.string().optional(),
          requestId: z.string().optional(),
        })
        .passthrough(),
    })
    .passthrough(),
});
export const ledgerOperationStatusSchema = z.union([
  z.strictObject({
    operationId: z.string().min(1).max(200),
    actorAccountId: coreUuid,
    tripId: coreUuid,
    requestDigest: coreHash,
    state: z.literal("REJECTED"),
    receipt: rejectedLedgerReceiptSchema,
  }),
  z.strictObject({
    operationId: z.string().min(1).max(200),
    actorAccountId: coreUuid,
    tripId: coreUuid,
    requestDigest: coreHash,
    state: z.enum(["CONFIRMED", "REJECTED"]),
    receipt: z.union([
      ledgerExpenseMutationResponseSchema,
      ledgerPaymentRecordMutationResponseSchema,
      journeyCurrencyCommitSchema,
      expenseConflictChainResolutionResponseSchema,
      personalSettlementPaymentMutationResponseSchema,
    ]),
  }),
  z.strictObject({
    operationId: z.string().min(1).max(200),
    actorAccountId: coreUuid,
    tripId: coreUuid,
    requestDigest: z.null(),
    state: z.enum(["UNKNOWN", "NO_COMMITTED_RESULT"]),
    receipt: z.null(),
  }),
]);
export function projectLedgerOperation(
  rows: readonly LedgerOperationRow[],
  actor: string,
  trip: string,
  operation: string,
  query: LedgerOperationQuery,
) {
  if (
    rows.some(
      (row) =>
        row.actor_user_id !== actor ||
        row.journey_id !== trip ||
        (query.exactKey && row.idempotency_key !== operation),
    )
  )
    throw new Error("RESULT_MISMATCH");
  const common = { operationId: operation, actorAccountId: actor, tripId: trip };
  const incomplete = (row: LedgerOperationRow) =>
    row.completed_at === null ||
    row.response_status === null ||
    row.response_body === null;
  if (query.exactKey && (!rows.length || rows.some(incomplete)))
    return ledgerOperationStatusSchema.parse({
      ...common,
      requestDigest: null,
      state: rows.length ? "UNKNOWN" : "NO_COMMITTED_RESULT",
      receipt: null,
    });
  const candidates = rows.filter((row) => {
    const body = (row.resolved_receipt ?? row.response_body) as {
      entity?: { id?: string };
      canonical?: { id?: string };
      record?: { id?: string };
      changeId?: string;
      error?: { expenseId?: string };
    } | null;
    if (query.kind === "PERSONAL_PAYMENT")
      return (
        row.idempotency_key === operation &&
        (row.response_status === null || body?.record?.id === query.targetId)
      );
    return (
      !query.targetId ||
      query.kind === "EXPENSE_PAYMENT_RECORD" ||
      (query.kind === "CURRENCY"
        ? query.targetId === trip || query.targetId === body?.changeId
        : query.targetId ===
          (body?.entity?.id ?? body?.canonical?.id ?? body?.error?.expenseId))
    );
  });
  if (rows.length && !candidates.length) throw new Error("OPERATION_TARGET_MISMATCH");
  if (candidates.length > 1) throw new Error("OPERATION_LOOKUP_AMBIGUOUS");
  const row = candidates[0];
  if (row?.restricted) throw new Error("LEDGER_RECEIPT_RESTRICTED");
  if (!row || row.response_status === null || incomplete(row))
    return ledgerOperationStatusSchema.parse({
      ...common,
      requestDigest: null,
      state: "UNKNOWN",
      receipt: null,
    });
  if (row.actor_user_id !== actor || row.journey_id !== trip)
    throw new Error("RESULT_MISMATCH");
  if (row.response_status >= 400 && !row.resolved_receipt) {
    const receipt = rejectedLedgerReceiptSchema.parse({
      responseStatus: row.response_status,
      responseBody: row.response_body,
    });
    const error = receipt.responseBody.error;
    if (
      !["EXPENSE", "VALUATION"].includes(query.kind) ||
      row.command_type !== "EXPENSE_COMMAND_V2" ||
      error.envelope.idempotencyKey !== row.idempotency_key ||
      (operation !== error.commandId && operation !== row.idempotency_key) ||
      error.commandId !== error.envelope.commandId ||
      error.expenseId !== error.current.id ||
      error.current.journeyId !== trip ||
      (query.kind === "VALUATION" && error.commandType !== "APPLY_VALUATION")
    )
      throw new Error("RESULT_MISMATCH");
    return ledgerOperationStatusSchema.parse({
      ...common,
      requestDigest: row.payload_hash,
      state: "REJECTED",
      receipt,
    });
  }
  let body = row.resolved_receipt ?? row.response_body;
  if (query.kind === "PERSONAL_PAYMENT") {
    const stored = z
      .strictObject({
        record: z.record(z.string(), z.unknown()),
        idempotentReplay: z.literal(false),
      })
      .parse(body);
    const record = personalPaymentRowToDto(stored.record);
    const creation = row.command_type === "CREATE_PERSONAL_SETTLEMENT_PAYMENT";
    const deletion = row.command_type === "DELETE_PERSONAL_SETTLEMENT_PAYMENT";
    if (
      !commands.PERSONAL_PAYMENT.some((command) => command === row.command_type) ||
      row.response_status !== (creation ? 201 : 200) ||
      record.id !== query.targetId ||
      record.journeyId !== trip ||
      record.ownerUserId !== actor ||
      record.revision < (creation ? 1 : 2) ||
      (creation && record.revision !== 1) ||
      deletion !== (record.deletedAt !== null)
    )
      throw new Error("RESULT_MISMATCH");
    body = { record, idempotentReplay: false };
  }
  if (query.kind === "EXPENSE_RESOLUTION" && query.exactKey) {
    const result = expenseConflictChainResolutionResponseSchema.parse(body);
    if (
      row.command_type !== "RESOLVE_EXPENSE_CHAIN_V2" ||
      row.response_status !== 200 ||
      result.resolutionReceipt.idempotencyKey !== operation ||
      result.canonical.journeyId !== trip
    )
      throw new Error("RESULT_MISMATCH");
  }
  const receipt = receiptSchemas[query.kind].parse(body);
  return ledgerOperationStatusSchema.parse({
    ...common,
    requestDigest: row.payload_hash,
    state: "CONFIRMED",
    receipt,
  });
}
export async function ledgerOperationReadBoundary(
  request: Request,
  actor: string,
  gateway: Pick<
    DevBackendGateway,
    "canReadTrip" | "bootstrapLedger" | "readLedgerOperation"
  >,
) {
  const reply = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
          Vary: "Authorization",
        },
      }),
    fail = (status: number, code: string) =>
      reply(status, { error: { code, message: code } });
  const url = new URL(request.url),
    match = /^\/v2\/trips\/([^/]+)\/ledger\/operations\/([^/]+)$/.exec(url.pathname);
  if (request.method !== "GET") return fail(405, "METHOD_NOT_ALLOWED");
  let operation: string;
  try {
    operation = decodeURIComponent(match?.[2] ?? "");
  } catch {
    return fail(400, "INVALID_PAYLOAD");
  }
  const query = ledgerOperationQuerySchema.safeParse(
    Object.fromEntries(url.searchParams),
  );
  if (
    !match ||
    !coreUuid.safeParse(match[1]).success ||
    !operation ||
    operation.length > 200 ||
    operation.trim() !== operation ||
    request.body !== null ||
    new Set(url.searchParams.keys()).size !== [...url.searchParams.keys()].length ||
    !query.success ||
    (query.data.kind === "PERSONAL_PAYMENT" && !coreUuid.safeParse(operation).success)
  )
    return fail(400, "INVALID_PAYLOAD");
  try {
    if (!(await gateway.canReadTrip(actor, match[1]))) return fail(403, "FORBIDDEN");
    const access = await gateway.bootstrapLedger(actor, match[1]);
    if (
      access.journey.id !== match[1] ||
      access.actor.userId !== actor ||
      !access.actor.capabilities.canRead
    )
      return fail(403, "FORBIDDEN");
    if (!gateway.readLedgerOperation) return fail(503, "CAPABILITY_UNAVAILABLE");
    const result = ledgerOperationStatusSchema.parse(
      await gateway.readLedgerOperation(actor, match[1], operation, query.data),
    );
    if (
      result.actorAccountId !== actor ||
      result.tripId !== match[1] ||
      result.operationId !== operation ||
      (result.state === "NO_COMMITTED_RESULT" && !query.data.exactKey)
    )
      throw new Error("RESULT_MISMATCH");
    return reply(
      200,
      query.data.kind === "PERSONAL_PAYMENT"
        ? personalSettlementPaymentOperationResultSchema.parse(result)
        : result,
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    return code === "OPERATION_LOOKUP_AMBIGUOUS" || code === "LEDGER_RECEIPT_RESTRICTED"
      ? fail(409, code)
      : code === "OPERATION_TARGET_MISMATCH"
        ? fail(404, code)
        : fail(503, "CAPABILITY_UNAVAILABLE");
  }
}

export function personalPaymentRowToDto(
  row: Record<string, unknown>,
): PersonalSettlementPaymentDto {
  return {
    id: String(row.id),
    journeyId: String(row.journey_id),
    ownerUserId: String(row.owner_user_id),
    ownerMemberId: String(row.owner_member_id),
    counterpartyMemberId: String(row.counterparty_member_id),
    direction: row.direction as PersonalSettlementPaymentDto["direction"],
    amountMinor: Number(row.amount_minor),
    currency: String(row.currency),
    scale: Number(row.scale),
    occurredAt: String(row.occurred_at),
    economicDate: String(row.economic_date ?? String(row.occurred_at).slice(0, 10)),
    economicDateSource:
      row.economic_date_source == null
        ? null
        : (String(
            row.economic_date_source,
          ) as PersonalSettlementPaymentDto["economicDateSource"]),
    note: row.note == null ? null : String(row.note),
    recordedEquivalentMinor:
      row.recorded_equivalent_minor == null
        ? null
        : Number(row.recorded_equivalent_minor),
    recordedEquivalentCurrency:
      row.recorded_equivalent_currency == null
        ? null
        : String(row.recorded_equivalent_currency),
    recordedEquivalentScale:
      row.recorded_equivalent_scale == null
        ? null
        : Number(row.recorded_equivalent_scale),
    referenceRateDecimal:
      row.reference_rate_decimal == null ? null : String(row.reference_rate_decimal),
    referenceRateDate:
      row.reference_rate_date == null ? null : String(row.reference_rate_date),
    referenceSource: row.reference_source == null ? null : String(row.reference_source),
    referenceProvenance:
      row.reference_provenance == null
        ? null
        : (row.reference_provenance as Record<string, unknown>),
    revision: Number(row.revision),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    deletedAt: row.deleted_at == null ? null : String(row.deleted_at),
  };
}
