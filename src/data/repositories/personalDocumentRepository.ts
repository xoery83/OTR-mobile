import { z } from "zod";
import {
  personalDocument,
  type PersonalDocument,
} from "../api/personalDocumentDirectory";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import {
  createDocumentCache,
  reconcileDocumentCache,
  type CacheFiles,
} from "./documentCache";
import type { CoreDatabase } from "./tripCoreV2Repository";
import type { ImportDocument } from "./importDocumentsRepository";

type Ports = {
  account: () => Promise<string>;
  enabled: (scope: AccountRequestContext) => boolean;
  files: CacheFiles;
  directory: (scope: AccountRequestContext) => Promise<PersonalDocument[]>;
  download: (accountId: string, document: PersonalDocument) => Promise<Uint8Array | null>;
};
type Row = { document_id: string; descriptor: string; created_at: string };
function decode(row: Row) {
  const doc = personalDocument.parse(JSON.parse(row.descriptor));
  if (doc.documentId !== row.document_id || doc.createdAt !== row.created_at)
    throw Error("INBOX_DIRECTORY_INVALID");
  return doc;
}
function cached(doc: PersonalDocument) {
  return {
    id: doc.documentId,
    sha256: doc.sha256,
    byteCount: doc.byteSize,
    cloud: {
      owner: true,
      contentVersion: doc.contentVersion,
      revision: doc.revision,
      accessRevision: doc.revision,
      receipt: doc.receiptId,
    },
  };
}
const refreshing = new Map<string, Promise<boolean>>();
export function createPersonalDocumentRepository(db: CoreDatabase, ports: Ports) {
  const check = async (scope: AccountRequestContext) => {
    if (scope.tripId || !ports.enabled(scope)) throw Error("INBOX_CLOSED");
    await assertAccountRequestContext(scope, ports.account);
  };
  const cache = (scope: AccountRequestContext) =>
    createDocumentCache(db, scope, ports.account, ports.files);
  async function replace(scope: AccountRequestContext) {
    await check(scope);
    const docs = await ports.directory(scope);
    const incoming = docs.map((doc) => JSON.stringify(personalDocument.parse(doc)));
    await check(scope);
    let changed = false;
    await withAccountApplyGate(async () => {
      await check(scope);
      await db.withTransactionAsync(async () => {
        const prior = await db.getAllAsync<Row>(
          "SELECT * FROM personal_document_directory WHERE account_id=? ORDER BY document_id",
          scope.accountId,
        );
        if (
          prior.length === incoming.length &&
          prior.every(
            (r, i) =>
              r.descriptor === incoming[i] &&
              r.document_id === docs[i].documentId &&
              r.created_at === docs[i].createdAt,
          )
        )
          return;
        await db.runAsync(
          "DELETE FROM personal_document_directory WHERE account_id=?",
          scope.accountId,
        );
        for (const [i, doc] of docs.entries()) {
          await db.runAsync(
            "INSERT INTO personal_document_directory(account_id,document_id,created_at,descriptor) VALUES(?,?,?,?)",
            scope.accountId,
            doc.documentId,
            doc.createdAt,
            incoming[i],
          );
        }
        await check(scope);
        changed = true;
      });
    });
    if (changed)
      await reconcileDocumentCache(db, ports.files, scope).catch(() => undefined);
    await check(scope);
    return changed;
  }
  async function find(scope: AccountRequestContext, id: string) {
    await check(scope);
    const key = z.uuid().parse(id.slice("inbox:".length));
    if (id !== "inbox:" + key) throw Error("DOCUMENTS_NOT_FOUND");
    const row = await db.getFirstAsync<Row>(
      "SELECT * FROM personal_document_directory WHERE account_id=? AND document_id=?",
      scope.accountId,
      key,
    );
    if (!row) throw Error("DOCUMENTS_NOT_FOUND");
    return decode(row);
  }
  async function project(scope: AccountRequestContext, docs: PersonalDocument[]) {
    const present = await cache(scope).present(docs.map(cached));
    await check(scope);
    return docs.map((doc): ImportDocument => ({
      captureId: "inbox:" + doc.documentId,
      accountId: scope.accountId,
      tripId: null,
      kind: "FILE",
      payloadId: doc.receiptId,
      sha256: doc.sha256,
      byteCount: doc.byteSize,
      declaredContentType: doc.mediaType,
      localAvailable: present.has(doc.documentId),
      originalFilename: doc.title,
      recordedAt: doc.createdAt,
      jobId: null,
      batchId: null,
      inputId: null,
      visibility: "PRIVATE",
      custody: "CLOUD_PRIVATE",
      cloudOriginal: "INBOX",
      cloud: cached(doc).cloud,
    }));
  }
  async function attachReceipts(scope: AccountRequestContext, locals: ImportDocument[]) {
    await check(scope);
    const ids = locals
      .filter(
        (local) =>
          local.localAvailable &&
          local.accountId === scope.accountId &&
          local.tripId === null &&
          local.kind === "FILE" &&
          local.declaredContentType === "application/pdf" &&
          z.uuid().safeParse(local.captureId).success,
      )
      .map((local) => local.captureId);
    if (!ids.length) return locals;
    const rows = await db.getAllAsync<Row>(
      `SELECT * FROM personal_document_directory WHERE account_id=? AND document_id IN (${ids.map(() => "?").join(",")})`,
      scope.accountId,
      ...ids,
    );
    await check(scope);
    const docs = new Map(rows.map((row) => [row.document_id, decode(row)]));
    return locals.map((local) => {
      const doc = docs.get(local.captureId);
      if (!doc || doc.sha256 !== local.sha256 || doc.byteSize !== local.byteCount)
        return local;
      return { ...local, cloud: cached(doc).cloud, cloudOriginal: "INBOX" as const };
    });
  }
  return {
    enabled: ports.enabled,
    async refresh(scope: AccountRequestContext) {
      await check(scope);
      const key = JSON.stringify([scope.accountId, scope.generation]);
      let task = refreshing.get(key);
      if (!task) {
        task = replace(scope).finally(() => refreshing.delete(key));
        refreshing.set(key, task);
      }
      return task;
    },
    async list(
      scope: AccountRequestContext,
      limit: number,
      before?: { recordedAt: string; captureId: string },
    ) {
      await check(scope);
      const rows = await db.getAllAsync<Row>(
        `
         SELECT d.* FROM personal_document_directory d WHERE account_id=?
         ${before ? "AND (created_at<? OR (created_at=? AND 'inbox:'||document_id<?))" : ""}
         AND NOT EXISTS (
           SELECT 1 FROM local_capture_inbox c JOIN local_capture_payloads p ON p.account_id=c.account_id AND p.id=c.payload_id
           WHERE c.account_id=d.account_id AND c.trip_id IS NULL AND c.id=d.document_id
             AND c.kind='FILE' AND c.declared_content_type='application/pdf'
             AND p.sha256=json_extract(d.descriptor,'$.sha256') AND p.byte_count=json_extract(d.descriptor,'$.byteSize')
             AND typeof(p.bytes)='blob' AND length(p.bytes)=p.byte_count)
         ORDER BY created_at DESC,document_id DESC LIMIT ?`,
        scope.accountId,
        ...(before ? [before.recordedAt, before.recordedAt, before.captureId] : []),
        limit,
      );
      return project(scope, rows.map(decode));
    },
    attachReceipts,
    async read(scope: AccountRequestContext, id: string) {
      return (await project(scope, [await find(scope, id)]))[0];
    },
    async original(scope: AccountRequestContext, id: string) {
      const doc = await find(scope, id);
      const managed = cache(scope),
        identity = cached(doc);
      let bytes = await managed.read(identity);
      if (!bytes) {
        await check(scope);
        const remote = await ports.download(scope.accountId, doc);
        if (!remote) throw Error("INBOX_UNAVAILABLE");
        await check(scope);
        await managed.publish(identity, remote);
        bytes = await managed.read(identity);
      }
      if (!bytes || JSON.stringify(doc) !== JSON.stringify(await find(scope, id)))
        throw Error("DOCUMENTS_ORIGINAL_CHANGED");
      const [document] = await project(scope, [doc]);
      return { document, bytes };
    },
  };
}
