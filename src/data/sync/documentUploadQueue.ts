import {
  localImportDocumentId,
  universalP1Identity,
} from "../../domain/trip/universalImportIdentity";
import {
  describeUpload,
  uploadRequest,
  type DocumentUpload,
} from "../api/documentUpload";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import type {
  CoreDatabase,
  createTripCoreV2Repository,
} from "../repositories/tripCoreV2Repository";
import { createSyncEngine, SyncConflictError } from "./syncEngine";
import { createSyncOperationRepository } from "./syncOperationRepository";
import type { createDocumentUploadWorker } from "./documentUploadWorker";
const kind = "DOCUMENT_ORIGINAL_V21";
export function documentPromotionOperation(request: DocumentUpload) {
  if (!request.expectedRevision) throw Error("UPLOAD_REVISION_REQUIRED");
  return universalP1Identity(
    request.documentId,
    describeUpload(request).metadataDigest,
    "document-promotion/v1",
  );
}
export function admitsTransfer(scope: AccountRequestContext) {
  return (
    process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT === scope.accountId &&
    process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP === scope.tripId
  );
}
type Ports = {
  db: CoreDatabase;
  account: () => Promise<string>;
  core: Pick<ReturnType<typeof createTripCoreV2Repository>, "acceptedSnapshot">;
  upload: ReturnType<typeof createDocumentUploadWorker>;
  local: (id: string, hash: string, length: number) => Promise<Uint8Array | null>;
  enabled: () => boolean;
};
export function documentTransfers(scope: AccountRequestContext, ports: Ports) {
  const { account, db } = ports;
  const { tripId, accountId } = scope;
  const check = async () => {
    await assertAccountRequestContext(scope, account);
    if (!ports.enabled() || !admitsTransfer(scope)) throw Error("UPLOAD_CLOSED");
  };
  async function current(id: string, expected?: DocumentUpload) {
    await check();
    const pending = await db.getFirstAsync(
      `SELECT 1 FROM trip_core_pending_intents WHERE account_id=? AND trip_id=? AND reconciled_revision IS NULL
       AND state IN ('BLOCKED','PENDING','IN_FLIGHT','APPLIED') AND instr(lower(canonical_intent_text), lower(?))>0 LIMIT 1`,
      accountId,
      tripId,
      id,
    );
    if (pending) throw Error("UPLOAD_WAITING_FOR_CORE");
    const accepted = await ports.core.acceptedSnapshot(scope);
    await check();
    const doc = accepted?.graph.trip_operational_documents.find((d) => d.id === id);
    if (
      !accepted?.actor.active ||
      accepted.actor.accountId !== accountId ||
      accepted.actor.tripId !== tripId ||
      !doc ||
      doc.hidden_at ||
      doc.trip_id !== tripId ||
      doc.owner_account_id !== accountId ||
      doc.visibility !== "PRIVATE" ||
      doc.media_type !== "application/pdf" ||
      typeof doc.byte_size !== "number" ||
      doc.byte_size > 10 * 1024 ** 2 ||
      typeof doc.sha256 !== "string" ||
      id !== localImportDocumentId(accountId, tripId, doc.sha256)
    )
      return null;
    if (
      expected &&
      doc.custody === "AUTHORIZED_COPY" &&
      doc.content_version === expected.contentVersion &&
      doc.sha256 === expected.sha256 &&
      doc.byte_size === expected.byteSize &&
      typeof doc.custody_receipt_id === "string" &&
      doc.storage_object_key === "attachment:" + doc.custody_receipt_id
    )
      return expected;
    if (doc.custody !== "LOCAL_ONLY") return null;
    const parsed = uploadRequest.safeParse({
      version: 1,
      documentId: id,
      contentVersion: doc.content_version,
      expectedRevision: doc.revision,
      title: doc.title,
      mediaType: doc.media_type,
      byteSize: doc.byte_size,
      sha256: doc.sha256,
      links: [],
    });
    if (
      !parsed.success ||
      !parsed.data.expectedRevision ||
      (expected && JSON.stringify(expected) !== JSON.stringify(parsed.data))
    )
      return null;
    return parsed.data;
  }
  async function enqueue(id: string) {
    const request = await current(id);
    if (!request || !(await ports.local(accountId, request.sha256, request.byteSize)))
      throw Error("UPLOAD_NO_ORIGINAL");
    const payloadJson = JSON.stringify(request);
    return withAccountApplyGate(async () => {
      await check();
      const prior = await db.getFirstAsync<{
        id: string;
        payload_json: string;
        status: string;
      }>(
        `SELECT id,payload_json,status FROM sync_operations
       WHERE owner_user_id=? AND trip_id=? AND entity_id=? AND operation_type=? AND base_version=? LIMIT 1`,
        accountId,
        tripId,
        id,
        kind,
        request.expectedRevision!,
      );
      if (prior) {
        if (
          !["PENDING", "RETRYABLE", "PROCESSING"].includes(prior.status) ||
          prior.payload_json !== payloadJson
        )
          throw Error("UPLOAD_CONFLICT");
        return prior.id;
      }
      const operationId = documentPromotionOperation(request);
      await createSyncOperationRepository(db, account, undefined, {
        accountId,
        tripId,
        operationId,
      }).enqueue({
        id: operationId,
        entityId: id,
        entityType: "DOCUMENT",
        operationType: kind,
        tripId,
        idempotencyKey: operationId,
        baseVersion: request.expectedRevision!,
        status: "PENDING",
        nextAttemptAt: null,
        payloadJson,
      });
      return operationId;
    });
  }
  async function wake() {
    await check();
    const work = await db.getAllAsync<{ id: string }>(
      `SELECT id FROM sync_operations WHERE owner_user_id=? AND trip_id=? AND operation_type=?
   AND status IN ('PROCESSING','PENDING','RETRYABLE') AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY created_at LIMIT 4`,
      accountId,
      tripId,
      kind,
      new Date().toISOString(),
    );
    for (const { id: operationId } of work) {
      await check();
      const repo = createSyncOperationRepository(db, account, undefined, {
        accountId,
        tripId,
        operationId,
      });
      await createSyncEngine(
        repo,
        {
          async push(op) {
            const request = uploadRequest.parse(JSON.parse(op.payloadJson));
            if (
              op.idempotencyKey !== operationId ||
              op.entityId !== request.documentId ||
              !request.expectedRevision ||
              op.baseVersion !== request.expectedRevision ||
              op.ownerUserId !== accountId ||
              op.tripId !== tripId ||
              request.links.length
            )
              throw new SyncConflictError("UPLOAD_SCOPE");
            const valid = async () => {
              if (!(await current(op.entityId, request))) return false;
              return !!(await db.getFirstAsync(
                "SELECT 1 FROM sync_operations WHERE id=? AND owner_user_id=? AND trip_id=? AND claim_owner=? AND status='PROCESSING' AND payload_json=?",
                operationId,
                accountId,
                tripId,
                op.claimOwner ?? null,
                op.payloadJson,
              ));
            };
            try {
              const result = await ports.upload(
                { operationId, scope, request },
                () => ports.local(accountId, request.sha256, request.byteSize),
                valid,
              );
              if (result.state !== "SERVER_VERIFIED" || !(await valid()))
                throw Error("UPLOAD_READBACK_REQUIRED");
            } catch (e) {
              if (
                e instanceof Error &&
                ["UPLOAD_CONFLICT", "UPLOAD_RETIRED"].includes(e.message)
              )
                throw new SyncConflictError(e.message);
              throw e;
            }
          },
        },
        undefined,
        (op) =>
          op.id === operationId &&
          op.entityType === "DOCUMENT" &&
          op.operationType === kind,
      ).run("AUTHENTICATED_ONLINE");
    }
  }
  return { current, enqueue, wake };
}

export async function nativeTransfers(
  scope: AccountRequestContext,
  enabled: () => boolean,
) {
  const [
    { requireAdoptedUserId: account },
    { readInitializedDatabase },
    { createTripCoreV2Repository },
    { tripCoreSha256Hex },
    { createDocumentUploadWorker },
    { readImportOriginal },
  ] = await Promise.all([
    import("../auth/authRepository"),
    import("../db/database"),
    import("../repositories/tripCoreV2Repository"),
    import("../repositories/tripCoreSha256"),
    import("./documentUploadWorker"),
    import("../files/importOriginalFileStore"),
  ]);
  const db = await readInitializedDatabase();
  return documentTransfers(scope, {
    db,
    account,
    enabled,
    core: createTripCoreV2Repository(db, account, tripCoreSha256Hex),
    upload: createDocumentUploadWorker(account),
    local: readImportOriginal,
  });
}
