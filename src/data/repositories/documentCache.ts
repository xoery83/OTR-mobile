import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { z } from "zod";
import { createUuid } from "../../domain/localId";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import type { CoreDatabase } from "./tripCoreV2Repository";

export type CacheDocument = {
  id: string;
  sha256: string;
  byteCount: number;
  cloud: {
    receipt: string;
    owner: boolean;
    revision: number;
    contentVersion: number;
    accessRevision: number;
  };
};
const writing = new Set<string>();
export type CacheFiles = {
  list: () => string[];
  save: (file: string, bytes: Uint8Array) => Promise<void>;
  read: (file: string, size: number) => Promise<Uint8Array | null>;
  remove: (file: string) => void;
  exists: (file: string, size: number) => boolean;
};
type Row = {
  file_id: string;
  document_id: string;
  receipt_id: string;
  content_version: number;
  revision: number;
  access_revision: number;
  sha256: string;
  byte_size: number;
  invalid: number;
  pinned: number;
};
function matches(r: Row, d: CacheDocument) {
  return (
    d.cloud.owner &&
    !r.invalid &&
    r.document_id === d.id &&
    r.receipt_id === d.cloud.receipt &&
    r.revision === d.cloud.revision &&
    r.content_version === d.cloud.contentVersion &&
    r.access_revision === d.cloud.accessRevision &&
    r.sha256 === d.sha256 &&
    r.byte_size === d.byteCount
  );
}
function valid(bytes: Uint8Array | null, d: CacheDocument) {
  return (
    !!bytes &&
    bytes.length === d.byteCount &&
    bytes.length > 0 &&
    bytes.length <= 12 * 1024 ** 2 &&
    bytesToHex(sha256(bytes)) === d.sha256
  );
}
// Enumerate only the managed directory. Snapshot filenames before querying the
// index so a new in-flight publication can never look like an abandoned file.
export async function reconcileDocumentCache(
  db: CoreDatabase,
  files: CacheFiles,
  scope?: Pick<AccountRequestContext, "accountId" | "tripId">,
) {
  const abandoned = new Set(scope ? [] : files.list().filter((id) => !writing.has(id)));
  const obsolete = new Set<string>();
  await db.withTransactionAsync(async () => {
    const rows = await db.getAllAsync<{ file_id: string; usable: number }>(
      `
      SELECT m.file_id, m.invalid=0 AND ((m.trip_id<>'' AND EXISTS (
        SELECT 1 FROM trip_core_scopes s
        JOIN trip_core_trip_operational_documents d ON d.cache_account_id=s.account_id AND d.trip_id=s.trip_id
        WHERE s.account_id=m.account_id AND s.trip_id=m.trip_id AND s.revoked=0 AND s.access_revision=m.access_revision
        AND d.id=m.document_id AND d.owner_account_id=m.account_id AND d.hidden_at IS NULL
        AND d.custody='AUTHORIZED_COPY' AND d.custody_receipt_id=m.receipt_id
        AND d.storage_object_key='attachment:'||m.receipt_id AND d.source_representation_id IS NULL
        AND d.revision=m.revision AND d.content_version=m.content_version AND d.sha256=m.sha256 AND d.byte_size=m.byte_size
      )) OR (m.trip_id='' AND EXISTS (
        SELECT 1 FROM personal_document_directory d
        WHERE d.account_id=m.account_id AND d.document_id=m.document_id
        AND json_extract(d.descriptor,'$.documentId')=m.document_id
        AND json_extract(d.descriptor,'$.receiptId')=m.receipt_id
        AND json_extract(d.descriptor,'$.revision')=m.revision AND m.access_revision=m.revision
        AND json_extract(d.descriptor,'$.contentVersion')=m.content_version
        AND json_extract(d.descriptor,'$.sha256')=m.sha256 AND json_extract(d.descriptor,'$.byteSize')=m.byte_size
      ))) AS usable FROM document_managed_copies m
      ${scope ? "WHERE account_id=? AND trip_id=?" : ""}`,
      ...(scope ? [scope.accountId, scope.tripId] : []),
    );
    for (const row of rows) {
      abandoned.delete(row.file_id);
      if (!row.usable) {
        await db.runAsync(
          "DELETE FROM document_managed_copies WHERE file_id=?",
          row.file_id,
        );
        obsolete.add(row.file_id);
      }
    }
  });
  for (const id of [...obsolete, ...abandoned]) {
    if (writing.has(id) || !z.uuid().safeParse(id).success) continue;
    try {
      files.remove(id);
    } catch {
      /* Next cold start retries by directory enumeration. */
    }
  }
}

export function scheduleDocumentCacheCleanup(
  db: CoreDatabase,
  scope?: Pick<AccountRequestContext, "accountId" | "tripId">,
) {
  void import("../files/documentCacheFiles")
    .then(({ documentCacheFiles }) =>
      reconcileDocumentCache(db, documentCacheFiles, scope),
    )
    .catch(() => undefined);
}

export function createDocumentCache(
  db: CoreDatabase,
  scope: AccountRequestContext,
  account: () => Promise<string>,
  files: CacheFiles,
) {
  const ids = [scope.accountId, scope.tripId];
  const check = () => assertAccountRequestContext(scope, account);
  const row = (id: string) =>
    db.getFirstAsync<Row>(
      "SELECT * FROM document_managed_copies WHERE account_id=? AND trip_id=? AND document_id=?",
      ...ids,
      id,
    );
  async function authorized(d: CacheDocument) {
    await check();
    if (!d.cloud.owner) return false;
    if (!scope.tripId) {
      const row = await db.getFirstAsync(
        `SELECT 1 FROM personal_document_directory WHERE account_id=? AND document_id=?
         AND json_extract(descriptor,'$.documentId')=document_id
         AND json_extract(descriptor,'$.receiptId')=? AND json_extract(descriptor,'$.revision')=?
         AND json_extract(descriptor,'$.contentVersion')=? AND json_extract(descriptor,'$.sha256')=?
         AND json_extract(descriptor,'$.byteSize')=?`,
        scope.accountId,
        d.id,
        d.cloud.receipt,
        d.cloud.revision,
        d.cloud.contentVersion,
        d.sha256,
        d.byteCount,
      );
      await check();
      return !!row && d.cloud.accessRevision === d.cloud.revision;
    }
    const found = await db.getFirstAsync(
      `SELECT 1 FROM trip_core_trip_operational_documents d
  JOIN trip_core_scopes s ON s.account_id=d.cache_account_id AND s.trip_id=d.trip_id
  JOIN trip_core_read_certificates c ON c.account_id=s.account_id AND c.trip_id=s.trip_id
  WHERE s.account_id=? AND s.trip_id=? AND d.id=? AND d.owner_account_id=s.account_id
  AND s.revoked=0 AND s.access_revision=? AND c.access_revision=s.access_revision AND c.complete=1
  AND d.hidden_at IS NULL AND d.custody='AUTHORIZED_COPY' AND d.custody_receipt_id=?
  AND d.storage_object_key='attachment:'||d.custody_receipt_id AND d.source_representation_id IS NULL
  AND d.content_version=? AND d.revision=? AND d.byte_size=? AND d.sha256=?
  AND NOT EXISTS(SELECT 1 FROM trip_deletion_tombstones t WHERE t.account_id=s.account_id AND t.trip_id=s.trip_id)`,
      ...ids,
      d.id,
      d.cloud.accessRevision,
      d.cloud.receipt,
      d.cloud.contentVersion,
      d.cloud.revision,
      d.byteCount,
      d.sha256,
    );
    await check();
    return !!found;
  }
  async function drop(r: Row) {
    await check();
    const result = await db.runAsync(
      "DELETE FROM document_managed_copies WHERE account_id=? AND trip_id=? AND document_id=? AND file_id=?",
      ...ids,
      r.document_id,
      r.file_id,
    );
    if (result.changes === 1) files.remove(z.uuid().parse(r.file_id));
  }
  return {
    async present(authorizedDocs: CacheDocument[]) {
      await check();
      const existing = await db.getAllAsync<Row>(
        "SELECT * FROM document_managed_copies WHERE account_id=? AND trip_id=? AND invalid=0",
        ...ids,
      );
      const docs = new Map(authorizedDocs.map((d) => [d.id, d]));
      const out = new Set<string>();
      for (const r of existing) {
        const d = docs.get(r.document_id);
        if (d && matches(r, d) && files.exists(z.uuid().parse(r.file_id), r.byte_size))
          out.add(d.id);
      }
      await check();
      return out;
    },
    async read(d: CacheDocument) {
      if (!(await authorized(d))) return null;
      const r = await row(d.id);
      if (!r || !matches(r, d)) return null;
      const bytes = await files.read(z.uuid().parse(r.file_id), r.byte_size);
      if (!valid(bytes, d)) {
        await drop(r);
        return null;
      }
      const current = await row(d.id);
      if (
        !current ||
        current.file_id !== r.file_id ||
        !matches(current, d) ||
        !(await authorized(d))
      )
        return null;
      return bytes;
    },
    async publish(d: CacheDocument, bytes: Uint8Array, pin = false) {
      if (!valid(bytes, d) || !(await authorized(d))) throw Error("CACHE_UNAVAILABLE");
      const file = createUuid();
      writing.add(file);
      let staged = false;
      let committed = false;
      try {
        await files.save(file, bytes);
        staged = true;
        if (!valid(await files.read(file, d.byteCount), d))
          throw Error("CACHE_INTEGRITY");
        await withAccountApplyGate(async () => {
          let previous: Row | null = null;
          await db.withTransactionAsync(async () => {
            if (!(await authorized(d))) throw Error("CACHE_REVOKED");
            previous = await row(d.id);
            await db.runAsync(
              `INSERT INTO document_managed_copies
          (account_id,trip_id,document_id,file_id,receipt_id,content_version,revision,access_revision,byte_size,sha256,verified_at,pinned)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(account_id,trip_id,document_id) DO UPDATE SET
          file_id=excluded.file_id,receipt_id=excluded.receipt_id,content_version=excluded.content_version,
          revision=excluded.revision,access_revision=excluded.access_revision,byte_size=excluded.byte_size,
          sha256=excluded.sha256,verified_at=excluded.verified_at,pinned=excluded.pinned,invalid=0`,
              ...ids,
              d.id,
              file,
              d.cloud.receipt,
              d.cloud.contentVersion,
              d.cloud.revision,
              d.cloud.accessRevision,
              d.byteCount,
              d.sha256,
              Date.now(),
              pin || previous?.pinned ? 1 : 0,
            );
            await check();
          });
          committed = true;
          const old = previous as Row | null;
          if (old && old.file_id !== file) files.remove(z.uuid().parse(old.file_id));
        });
      } finally {
        writing.delete(file);
        if (staged && !committed) files.remove(file);
      }
    },
    async release(id: string) {
      await check();
      const r = await row(id);
      if (r) await drop(r);
    },
    async trim(pressure = false) {
      await check();
      const rows = await db.getAllAsync<Row>(
        "SELECT * FROM document_managed_copies WHERE account_id=? AND trip_id=? AND (invalid=1 OR (pinned=0 AND ?=1))",
        ...ids,
        pressure ? 1 : 0,
      );
      for (const entry of rows) await drop(entry);
    },
  };
}
