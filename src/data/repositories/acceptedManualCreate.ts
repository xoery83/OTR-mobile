import type { AccountRequestContext } from "../auth/accountRequestContext";
import { coreFieldState } from "@/domain/trip/tripCoreV2";
import type { CoreDatabase } from "./tripCoreV2Repository";
import { validateCoreCommand } from "@/domain/trip/tripCoreV2Commands";
import { validateCoreReceipt } from "@/domain/trip/tripCoreV2Receipt";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { tripCoreSha256Hex } from "./tripCoreSha256";
// A clean device has the accepted Item but no local Create journal. Core still
// checks its own original receipt on submit. Any known local Create keeps the
// stronger existing receipt check, including Reviewed Source and Import history.
export async function hasAcceptedManualFlightCreate(
  database: Pick<CoreDatabase, "getAllAsync" | "getFirstAsync">,
  context: AccountRequestContext,
  itemId: string,
  fieldState: unknown,
) {
  if (await hasAcceptedManualCreate(database, context, itemId, "P2")) return true;
  const fields = coreFieldState.safeParse(fieldState);
  const title = fields.data?.["itinerary_events.title"];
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
  admissionMode: "MANUAL" | "IMPORT" = "MANUAL",
) {
  if (admissionMode === "IMPORT" && family !== "P1") return false;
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
      command.admission.mode !== admissionMode ||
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
