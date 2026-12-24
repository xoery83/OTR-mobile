import type { AccountRequestContext } from "../auth/accountRequestContext";
import { coreFieldState } from "@/domain/trip/tripCoreV2";
import type { CoreDatabase, createTripCoreV2Repository } from "./tripCoreV2Repository";
import { isNormalManualCoreCommand, validateCoreCommand, type CoreCommand } from "@/domain/trip/tripCoreV2Commands";
import { validateCoreReceipt } from "@/domain/trip/tripCoreV2Receipt";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { tripCoreSha256Hex } from "./tripCoreSha256";
// Sparse P2 still uses the current owning server contract for its authored details.
export async function hasAcceptedManualFlightCreate(
  database: Pick<CoreDatabase, "getAllAsync" | "getFirstAsync">,
  context: AccountRequestContext,
  itemId: string,
  fieldState: unknown,
) {
  if (await hasAcceptedManualCreate(database, context, itemId, "P2")) return true;
  const title = coreFieldState.safeParse(fieldState).data?.["itinerary_events.title"];
  if (title?.origin !== "MANUAL" || !title.protected || title.state !== "KNOWN")
    return false;
  return !(await database.getFirstAsync(
    `SELECT 1 FROM trip_core_pending_intents
     WHERE account_id=? AND trip_id=?
       AND json_extract(canonical_intent_text,'$.command')='CREATE_SPARSE_FLIGHT'
       AND json_extract(canonical_intent_text,'$.target.id')=?`,
    context.accountId,
    context.tripId,
    itemId,
  ));
}

// Retained exact Create provenance; caller owns transaction, Actor and revision fences.
export async function hasAcceptedManualCreate(
  database: Pick<CoreDatabase, "getAllAsync">,
  context: AccountRequestContext,
  itemId: string,
  family: "P1" | "P2" | "P3" | "P4" | "P5" | "P6",
  admissionMode: "MANUAL" | "IMPORT" | "REVIEWED_SOURCE" | "ANY_ACCEPTED" = "MANUAL",
) {
  const rows = await database.getAllAsync<{
    operation_id: string;
    canonical_intent_text: string;
    intent_sha256: string;
    payload_json: string;
    body_json: string;
    receipt_sha256: string;
  }>(
    `SELECT i.operation_id,i.canonical_intent_text,i.intent_sha256,op.payload_json,r.body_json,r.receipt_sha256
       FROM trip_core_pending_intents i JOIN sync_operations op ON op.id=i.queue_operation_id
       AND op.owner_user_id=i.account_id AND op.trip_id=i.trip_id AND op.entity_id=?
       AND op.entity_type='TRIP_CORE_V2' AND op.operation_type='CORE_V2_COMMAND'
       AND op.idempotency_key=i.operation_id AND op.id=i.operation_id AND op.status='COMPLETED'
       JOIN trip_core_trip_core_command_receipts r ON r.account_id=i.account_id AND r.trip_id=i.trip_id
       AND r.operation_id=i.operation_id AND r.intent_sha256=i.intent_sha256
       WHERE i.account_id=? AND i.trip_id=? AND i.state='APPLIED' AND i.reconciled_revision IS NOT NULL`,
    itemId,
    context.accountId,
    context.tripId,
  );
  for (const row of rows) {
    const command = validateCoreCommand(JSON.parse(row.canonical_intent_text));
    if (
      command.command !== (family === "P2" ? "CREATE_SPARSE_FLIGHT" : "CREATE_ITEM") ||
      (admissionMode === "ANY_ACCEPTED"
        ? !["MANUAL", "IMPORT", "REVIEWED_SOURCE", "AUTO_SOURCE"].includes(command.admission.mode)
        : command.admission.mode !== admissionMode) ||
      command.target.id !== itemId ||
      command.tripId !== context.tripId ||
      (family !== "P2" && (command.payload as { family?: string }).family !== family)
    )
      continue;
    const receipt = await validateCoreReceipt(
      JSON.parse(row.body_json),
      tripCoreSha256Hex,
    );
    if (
      command.operationId === row.operation_id &&
      row.payload_json === row.canonical_intent_text &&
      (await coreHashValue("otr-trip-core-intent-v2", command, tripCoreSha256Hex)) ===
        row.intent_sha256 &&
      receipt.actorAccountId === context.accountId &&
      receipt.tripId === context.tripId &&
      receipt.operationId === command.operationId &&
      receipt.command === command.command &&
      receipt.intentSha256 === row.intent_sha256 &&
      receipt.receiptSha256 === row.receipt_sha256 &&
      receipt.outcome === "APPLIED"
    )
      return true;
  }
  return false;
}

export function hasAcceptedItemCreate(
  database: Pick<CoreDatabase, "getAllAsync">,
  context: AccountRequestContext,
  itemId: string,
  family: "P1" | "P3" | "P4" | "P5" | "P6",
) {
  return hasAcceptedManualCreate(database, context, itemId, family, "ANY_ACCEPTED");
}

export async function hasFreshAcceptedItem(
  database: Pick<CoreDatabase, "getAllAsync">,
  core: Pick<
    ReturnType<typeof createTripCoreV2Repository>,
    "pending" | "retainedReceipt" | "readAcceptedSnapshotWithinTransaction"
  >,
  context: AccountRequestContext,
  itemId: string,
  isAllowedPendingEdit: (command: CoreCommand) => boolean | Promise<boolean> = () => false,
) {
  let accepted: Awaited<ReturnType<typeof core.readAcceptedSnapshotWithinTransaction>> | undefined;
  for (const { command, state } of await core.pending(context)) {
    if (command.target.id !== itemId) continue;
    if (command.target.kind !== "ITEM" || command.admission.mode !== "MANUAL" || state === "REVIEW")
      return false;
    if (state === "CONFLICT") {
      const baseVector = command.baseVector;
      const itemBase = baseVector.find((base) => base.kind === "ITEM" && base.id === itemId);
      if (!itemBase || itemBase.revision === null) return false;
      if (baseVector.length > 1) {
        if (command.command !== "RECONCILE_ITEM_DOCUMENTS" || !isNormalManualCoreCommand(command))
          return false;
        const { add, remove } = command.payload as { add: string[]; remove: string[] };
        if (
          baseVector.length !== 1 + add.length + remove.length ||
          baseVector.some((base) => base !== itemBase && (base.kind !== "DOCUMENT" || base.revision === null))
        ) return false;
      }
      const receipt = await core.retainedReceipt(context, command);
      if (
        receipt?.command !== command.command ||
        receipt.outcome !== "CONFLICT" ||
        receipt.errorCode !== "REVISION_CONFLICT" ||
        receipt.targetVector.length !== baseVector.length ||
        receipt.targetVector.some((target, index) => (
          target.kind !== baseVector[index].kind ||
          target.id !== baseVector[index].id ||
          target.baseRevision !== baseVector[index].revision ||
          target.committedRevision !== null
        ))
      ) return false;
      // A new edit can use a newer certified item while the losing intent stays durable.
      if (accepted === undefined) accepted = await core.readAcceptedSnapshotWithinTransaction(context);
      const item = accepted?.graph.itinerary_events.find((row) => row.id === itemId);
      if (typeof item?.semantic_revision !== "number" || item.semantic_revision <= itemBase.revision)
        return false;
      continue;
    }
    if (!(await isAllowedPendingEdit(command))) return false;
  }
  // Missing proof is not fresh history: orphaned or malformed Create records remain denied.
  const history = await database.getAllAsync<{
    body: string;
    entity_id: string | null;
    source: "INTENT" | "QUEUE";
    binding_valid: number;
  }>(
    `SELECT canonical_intent_text AS body,NULL AS entity_id,'INTENT' AS source,1 AS binding_valid FROM trip_core_pending_intents WHERE account_id=? AND trip_id=?
     UNION ALL SELECT payload_json AS body,entity_id,'QUEUE' AS source,(entity_type='TRIP_CORE_V2' AND operation_type='CORE_V2_COMMAND') AS binding_valid FROM sync_operations WHERE owner_user_id=? AND trip_id=? AND (entity_type='TRIP_CORE_V2' OR operation_type='CORE_V2_COMMAND')`,
    context.accountId,
    context.tripId,
    context.accountId,
    context.tripId,
  );
  for (const entry of history) {
    try {
      const command = validateCoreCommand(JSON.parse(entry.body));
      if (
        command.tripId !== context.tripId ||
        (entry.source === "QUEUE" &&
          (entry.binding_valid !== 1 || command.target.id !== entry.entity_id)) ||
        (command.target.id === itemId &&
          ["CREATE_ITEM", "CREATE_SPARSE_FLIGHT"].includes(command.command))
      )
        return false;
    } catch {
      return false;
    }
  }
  const receipts = await database.getAllAsync<{ body_json: string }>(
    "SELECT body_json FROM trip_core_trip_core_command_receipts WHERE account_id=? AND trip_id=?",
    context.accountId,
    context.tripId,
  );
  for (const entry of receipts) {
    try {
      const receipt = await validateCoreReceipt(
        JSON.parse(entry.body_json),
        tripCoreSha256Hex,
      );
      if (
        receipt.tripId !== context.tripId ||
        receipt.actorAccountId !== context.accountId ||
        (["CREATE_ITEM", "CREATE_SPARSE_FLIGHT"].includes(receipt.command) &&
          receipt.targetVector.some(
            (target) => target.kind === "ITEM" && target.id === itemId,
          ))
      )
        return false;
    } catch {
      return false;
    }
  }
  return true;
}
