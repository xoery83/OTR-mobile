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
import { announceLedgerQueueWorkAvailable } from "./ledgerQueueActivity";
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
  return transferQueue(scope, {
    ...ports,
    check,
    current,
    bytes: (request) => ports.local(accountId, request.sha256, request.byteSize),
  });
}

export function admitsPersonalTransfer(scope: AccountRequestContext) {
  return (
    scope.tripId === "" &&
    process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX === "1" &&
    process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT === scope.accountId
  );
}
function personalOperation(accountId: string, request: DocumentUpload) {
  return universalP1Identity(
    accountId,
    describeUpload(request).metadataDigest,
    "document-inbox/v1",
  );
}
const observers = new Set<(scope: AccountRequestContext, id: string) => void>();
function notify(scope: AccountRequestContext, id: string) {
  for (const fn of observers) {
    try {
      fn(scope, id);
    } catch {
      /* A view cannot change a committed operation. */
    }
  }
}
export type PersonalUploadState = "idle" | "queued" | "verified" | "conflict";
export function observePersonalUpload(
  scope: AccountRequestContext,
  id: string,
  changed: () => void,
) {
  const listener = (target: AccountRequestContext, key: string) => {
    if (
      target.accountId === scope.accountId &&
      target.generation === scope.generation &&
      target.tripId === "" &&
      key === id
    )
      changed();
  };
  observers.add(listener);
  return () => {
    observers.delete(listener);
  };
}
export async function readPersonalUploadState(
  db: CoreDatabase,
  account: () => Promise<string>,
  scope: AccountRequestContext,
  id: string,
): Promise<PersonalUploadState> {
  if (!admitsPersonalTransfer(scope)) throw Error("UPLOAD_CLOSED");
  await assertAccountRequestContext(scope, account);
  const row = await db.getFirstAsync<{ status: string }>(
    `SELECT status FROM sync_operations WHERE owner_user_id=? AND trip_id IS NULL
     AND entity_id=? AND operation_type=? AND entity_type='DOCUMENT' ORDER BY created_at DESC LIMIT 1`,
    scope.accountId,
    id,
    kind,
  );
  await assertAccountRequestContext(scope, account);
  if (!row) return "idle";
  if (row.status === "COMPLETED") return "verified";
  if (["PROCESSING", "PENDING", "RETRYABLE"].includes(row.status)) return "queued";
  return "conflict";
}

export function personalTransfers(
  scope: AccountRequestContext,
  ports: Omit<Ports, "core" | "local"> & {
    read: (id: string) => Promise<{
      capture: { accountId: string; id: string; tripId: string | null; state: string };
      bytes: Uint8Array;
    }>;
  },
) {
  const { db, account } = ports;
  const check = async () => {
    await assertAccountRequestContext(scope, account);
    if (!ports.enabled() || !admitsPersonalTransfer(scope)) throw Error("UPLOAD_CLOSED");
  };
  async function current(id: string, expected?: DocumentUpload) {
    await check();
    const row = await db.getFirstAsync<{
      title: string;
      byteSize: number;
      sha256: string;
    }>(
      `SELECT c.original_filename AS title,p.byte_count AS byteSize,p.sha256
       FROM local_capture_inbox c JOIN local_capture_payloads p ON p.account_id=c.account_id AND p.id=c.payload_id
       WHERE c.account_id=? AND c.id=? AND c.trip_id IS NULL AND c.state='INBOX' AND c.kind='FILE'
       AND c.declared_content_type='application/pdf' AND p.byte_count<=10485760
       AND typeof(p.bytes)='blob' AND length(p.bytes)=p.byte_count`,
      scope.accountId,
      id,
    );
    await check();
    if (!row) return null;
    const parsed = uploadRequest.safeParse({
      version: 1,
      documentId: id,
      contentVersion: 1,
      mediaType: "application/pdf",
      links: [],
      ...row,
    });
    if (
      !parsed.success ||
      (expected && JSON.stringify(expected) !== JSON.stringify(parsed.data))
    )
      return null;
    return parsed.data;
  }
  return transferQueue(scope, {
    ...ports,
    check,
    current,
    async bytes(request) {
      await check();
      const { capture, bytes } = await ports.read(request.documentId);
      await check();
      return capture.accountId === scope.accountId &&
        !capture.tripId &&
        capture.state === "INBOX" &&
        capture.id === request.documentId
        ? bytes
        : null;
    },
  });
}
function transferQueue(
  scope: AccountRequestContext,
  ports: Pick<Ports, "db" | "account" | "upload"> & {
    current: (id: string, expected?: DocumentUpload) => Promise<DocumentUpload | null>;
    bytes: (request: DocumentUpload) => Promise<Uint8Array | null>;
    check: () => Promise<void>;
  },
) {
  const { db, account, current, check } = ports;
  const { accountId } = scope;
  const tripId = scope.tripId || null;
  async function enqueue(id: string) {
    const request = await current(id);
    if (!request || !(await ports.bytes(request))) throw Error("UPLOAD_NO_ORIGINAL");
    const payloadJson = JSON.stringify(request);
    const queued = await withAccountApplyGate(async () => {
      await check();
      const prior = await db.getFirstAsync<{
        id: string;
        payload_json: string;
        status: string;
      }>(
        `SELECT id,payload_json,status FROM sync_operations
       WHERE owner_user_id=? AND trip_id IS ? AND entity_id=? AND operation_type=? AND base_version IS ? LIMIT 1`,
        accountId,
        tripId,
        id,
        kind,
        request.expectedRevision ?? null,
      );
      if (prior) {
        if (
          !["PENDING", "RETRYABLE", "PROCESSING"].includes(prior.status) ||
          prior.payload_json !== payloadJson
        )
          throw Error("UPLOAD_CONFLICT");
        return prior.id;
      }
      const operationId = tripId
        ? documentPromotionOperation(request)
        : personalOperation(accountId, request);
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
        baseVersion: request.expectedRevision ?? null,
        status: "PENDING",
        nextAttemptAt: null,
        payloadJson,
      });
      return operationId;
    });
    if (!tripId) notify(scope, id);
    announceLedgerQueueWorkAvailable();
    return queued;
  }
  async function wake() {
    await check();
    const work = await db.getAllAsync<{ id: string; entity_id: string }>(
      `SELECT id,entity_id FROM sync_operations WHERE owner_user_id=? AND trip_id IS ? AND operation_type=?
   AND status IN ('PROCESSING','PENDING','RETRYABLE') AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY created_at LIMIT 4`,
      accountId,
      tripId,
      kind,
      new Date().toISOString(),
    );
    for (const { id: operationId, entity_id } of work) {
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
              (tripId
                ? !request.expectedRevision
                : request.expectedRevision !== undefined ||
                  personalOperation(accountId, request) !== operationId) ||
              op.baseVersion !== (request.expectedRevision ?? null) ||
              op.ownerUserId !== accountId ||
              op.tripId !== tripId ||
              request.links.length
            )
              throw new SyncConflictError("UPLOAD_SCOPE");
            const valid = async () => {
              if (!(await current(op.entityId, request))) return false;
              return !!(await db.getFirstAsync(
                "SELECT 1 FROM sync_operations WHERE id=? AND owner_user_id=? AND trip_id IS ? AND claim_owner=? AND status='PROCESSING' AND payload_json=?",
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
                () => ports.bytes(request),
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
      if (!tripId) notify(scope, entity_id);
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

export async function nativePersonalTransfers(
  scope: AccountRequestContext,
  enabled: () => boolean,
) {
  const [
    { requireAdoptedUserId: account },
    { readInitializedDatabase },
    { createDocumentUploadWorker },
    { getDefaultLocalCaptureInboxRepository },
  ] = await Promise.all([
    import("../auth/authRepository"),
    import("../db/database"),
    import("./documentUploadWorker"),
    import("../repositories/defaultLocalCaptureInboxRepository"),
  ]);
  const captures = await getDefaultLocalCaptureInboxRepository();
  return personalTransfers(scope, {
    db: await readInitializedDatabase(),
    account,
    enabled,
    upload: (...args) => createDocumentUploadWorker(account)(...args),
    read: (id) => captures.getForSourceHandoff(id),
  });
}
