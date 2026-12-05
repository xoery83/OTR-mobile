import { coreUuid } from "@/domain/trip/tripCoreV2";
import {
  isNormalManualCoreCommand,
  validateCoreCommand,
  type CoreCommand,
} from "@/domain/trip/tripCoreV2Commands";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { validateCoreReceipt } from "@/domain/trip/tripCoreV2Receipt";
import type { ImportHash } from "@/domain/trip/flightImportReview";
import type { AccountRequestContext } from "../auth/accountRequestContext";
import type { CoreDatabase } from "./tripCoreV2Repository";
import { tripCoreSha256Hex } from "./tripCoreSha256";

export async function hasAcceptedCoreQueueDependency(
  database: Pick<CoreDatabase, "getFirstAsync">,
  scope: Pick<AccountRequestContext, "accountId" | "tripId">,
  command: CoreCommand,
  dependencyOperationId: string,
  hash: ImportHash = tripCoreSha256Hex,
  expectedPrimaryKind?: "ITEM",
) {
  const extra = !expectedPrimaryKind && command.command === "RECONCILE_ITEM_DOCUMENTS" && command.admission.mode === "MANUAL"
    ? await database.getFirstAsync<{ id: string | null }>(
        `SELECT item_dependency_operation_id AS id FROM trip_core_pending_intents
          WHERE account_id=? AND trip_id=? AND operation_id=?`,
        scope.accountId, scope.tripId, command.operationId,
      )
    : null;
  if (extra && extra.id !== null) {
    if (!coreUuid.safeParse(extra.id).success) return false;
    return await verifyCoreQueueDependency(database, scope, command, dependencyOperationId, hash, "DOCUMENT") &&
      verifyCoreQueueDependency(database, scope, command, extra.id, hash, "ITEM");
  }
  return verifyCoreQueueDependency(database, scope, command, dependencyOperationId, hash, expectedPrimaryKind);
}

async function verifyCoreQueueDependency(
  database: Pick<CoreDatabase, "getFirstAsync">,
  scope: Pick<AccountRequestContext, "accountId" | "tripId">,
  command: CoreCommand,
  dependencyOperationId: string,
  hash: ImportHash,
  expectedKind?: "ITEM" | "DOCUMENT",
) {
  const documents = command.command === "RECONCILE_ITEM_DOCUMENTS"
    ? command.payload as { add: string[]; remove: string[] }
    : null;
  const precedingDocument = documents?.add.length === 1 && documents.remove.length === 0
    ? documents.add[0]
    : undefined;
  const itemBase = command.baseVector.find(
    ({ kind, id }) => kind === "ITEM" && id === command.target.id,
  );
  const documentBase = precedingDocument && command.baseVector.length === 2
    ? command.baseVector.find(
        ({ kind, id, revision }) => kind === "DOCUMENT" && id === precedingDocument && revision === 1,
      )
    : undefined;
  if (
    command.tripId !== scope.tripId ||
    command.target.kind !== "ITEM" ||
    !itemBase?.revision ||
    !isNormalManualCoreCommand(command) ||
    !coreUuid.safeParse(dependencyOperationId).success ||
    dependencyOperationId === command.operationId
  )
    return false;

  const row = await database.getFirstAsync<{
    canonical_intent_text: string;
    intent_sha256: string;
    receipt_sha256: string;
    body_json: string;
    entity_id: string;
  }>(
    `SELECT i.canonical_intent_text,i.intent_sha256,r.receipt_sha256,r.body_json,q.entity_id
       FROM trip_core_pending_intents i
       JOIN sync_operations q ON q.id=i.queue_operation_id AND q.id=i.operation_id
           AND q.owner_user_id=i.account_id AND q.trip_id=i.trip_id
       JOIN trip_core_trip_core_command_receipts r ON r.operation_id=i.operation_id
           AND r.account_id=i.account_id AND r.trip_id=i.trip_id AND r.intent_sha256=i.intent_sha256
       WHERE i.account_id=? AND i.trip_id=? AND i.operation_id=? AND i.state='APPLIED'
         AND q.entity_type='TRIP_CORE_V2' AND q.operation_type='CORE_V2_COMMAND'
         AND q.status='COMPLETED' AND q.idempotency_key=q.id AND q.entity_id IN (?,?)
         AND q.payload_json=i.canonical_intent_text
         AND NOT EXISTS(SELECT 1 FROM trip_core_scopes s WHERE s.account_id=i.account_id
           AND s.trip_id=i.trip_id AND s.revoked=1)`,
    scope.accountId,
    scope.tripId,
    dependencyOperationId,
    itemBase.id,
    documentBase?.id ?? itemBase.id,
  );
  if (!row) return false;
  try {
    const prior = validateCoreCommand(JSON.parse(row.canonical_intent_text));
    const base = prior.target.kind === "DOCUMENT" ? documentBase : itemBase;
    if (!base || (expectedKind && expectedKind !== base.kind)) return false;
    if (
      prior.operationId !== dependencyOperationId ||
      prior.tripId !== scope.tripId ||
      prior.target.kind !== base.kind ||
      prior.target.id !== base.id ||
      row.entity_id !== base.id ||
      (base.kind === "DOCUMENT" && prior.command !== "CREATE_DOCUMENT_METADATA") ||
      !isNormalManualCoreCommand(prior) ||
      (await coreHashValue("otr-trip-core-intent-v2", prior, hash)) !== row.intent_sha256
    )
      return false;
    const receipt = await validateCoreReceipt(JSON.parse(row.body_json), hash);
    return (
      receipt.actorAccountId === scope.accountId &&
      receipt.tripId === scope.tripId &&
      receipt.operationId === dependencyOperationId &&
      receipt.command === prior.command &&
      receipt.intentSha256 === row.intent_sha256 &&
      receipt.receiptSha256 === row.receipt_sha256 &&
      (receipt.outcome === "APPLIED" || receipt.outcome === "NO_CHANGE") &&
      receipt.targetVector.some(
        (entry) =>
          entry.kind === base.kind &&
          entry.id === base.id &&
          entry.committedRevision === base.revision,
      )
    );
  } catch {
    return false;
  }
}
