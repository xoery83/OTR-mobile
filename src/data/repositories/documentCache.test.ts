import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { getAccountGeneration } from "../auth/accountGeneration";
import { runMigrations } from "../db/migrationRunner";
import type { CoreDatabase } from "./tripCoreV2Repository";
import {
  reconcileDocumentCache,
  createDocumentCache,
  type CacheFiles,
} from "./documentCache";

it("keeps verified downloads scoped over reopen, pressure, revocation and interrupted writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "document-cache-"));
  const path = join(dir, "queue.db");
  let sql = new DatabaseSync(path);
  const db = {
    execAsync: async (s: string) => sql.exec(s),
    getFirstAsync: async (s: string, ...args: SQLInputValue[]) =>
      sql.prepare(s).get(...args) ?? null,
    getAllAsync: async (s: string, ...args: SQLInputValue[]) =>
      sql.prepare(s).all(...args),
    runAsync: async (s: string, ...args: SQLInputValue[]) => sql.prepare(s).run(...args),
    withTransactionAsync: async (fn: () => Promise<void>) => {
      sql.exec("BEGIN");
      try {
        await fn();
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as CoreDatabase & { execAsync: (s: string) => Promise<void> };
  const scope = {
    accountId: randomUUID(),
    tripId: randomUUID(),
    generation: getAccountGeneration(),
  };
  let active: string = scope.accountId;
  const account = async () => active;
  const bytes = Buffer.from("%PDF-test");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const receipt = randomUUID(),
    id = randomUUID();
  const d = {
    id,
    sha256,
    byteCount: bytes.length,
    cloud: { owner: true, receipt, contentVersion: 1, revision: 1, accessRevision: 1 },
  };
  const copies = new Map<string, Uint8Array>();
  const files: CacheFiles = {
    list: () => [...copies.keys()],
    async save(k, b) {
      copies.set(k, b);
    },
    async read(k) {
      return copies.get(k) ?? null;
    },
    exists(k) {
      return copies.has(k);
    },
    remove: vi.fn((k) => {
      copies.delete(k);
    }),
  };
  const cache = () => createDocumentCache(db, scope, account, files);
  try {
    await runMigrations(db);
    const keys = [active, scope.tripId];
    sql
      .prepare(
        "INSERT INTO trip_core_scopes(account_id,trip_id,refresh_generation,access_revision,revoked) VALUES(?,?,1,1,0)",
      )
      .run(...keys);
    sql
      .prepare(
        `INSERT INTO trip_core_read_certificates(account_id,trip_id,epoch,revision,access_revision,applied_generation,actor_person_binding_hash,roster_hash,manifest_sha256,business_version,read_version,temporal_version,complete)
      VALUES(?,?,'epoch','1',1,1,?,?,?,2,2,1,1)`,
      )
      .run(...keys, sha256, sha256, sha256);
    sql
      .prepare(
        `INSERT INTO trip_core_trip_operational_documents
    (cache_account_id,mirror_key,id,trip_id,revision,owner_account_id,visibility,
      created_at,updated_at,field_state,title,media_type,byte_size,sha256,custody,
      storage_object_key,content_version,custody_receipt_id)
      VALUES(?,?,?, ?,1,?,'PRIVATE','time','time','{}','Hotel','application/pdf',?,?,'AUTHORIZED_COPY',?,1,?)`,
      )
      .run(
        active,
        id,
        id,
        scope.tripId,
        active,
        bytes.length,
        sha256,
        "attachment:" + receipt,
        receipt,
      );
    await cache().publish(d, bytes, true);
    sql.close();
    sql = new DatabaseSync(path);
    await cache().trim(true);
    expect(await cache().present([d])).toEqual(new Set([id]));
    expect(await cache().read(d)).toEqual(bytes);
    expect(await cache().read({ ...d, cloud: { ...d.cloud, owner: false } })).toBeNull();
    expect(
      await cache().read({ ...d, cloud: { ...d.cloud, receipt: randomUUID() } }),
    ).toBeNull();
    active = randomUUID();
    await expect(cache().read(d)).rejects.toThrow();
    active = scope.accountId;
    const save = files.save;
    files.save = async () => {
      throw Error("EXISTS");
    };
    await expect(cache().publish(d, bytes)).rejects.toThrow("EXISTS");
    expect(files.remove).not.toHaveBeenCalled();
    files.save = save;
    await expect(cache().publish(d, Buffer.alloc(bytes.length))).rejects.toThrow();
    expect(await cache().read(d)).toEqual(bytes);
    copies.set([...copies.keys()][0], Buffer.alloc(bytes.length));
    expect(await cache().read(d)).toBeNull();
    expect(copies.size).toBe(0);
    await cache().publish(d, bytes);
    await cache().trim(true);
    expect(copies.size).toBe(0);
    await cache().publish(d, bytes);
    await cache().release(id);
    expect(copies.size).toBe(0);
    files.save = async (k, b) => {
      await save(k, b);
      sql.exec("UPDATE trip_core_scopes SET revoked=1,access_revision=2");
    };
    await expect(cache().publish(d, bytes)).rejects.toThrow("CACHE_REVOKED");
    expect(copies.size).toBe(0);
    files.save = save;
    sql.exec(
      "UPDATE trip_core_scopes SET revoked=0,access_revision=2; UPDATE trip_core_read_certificates SET access_revision=2",
    );
    d.cloud.accessRevision = 2;
    await cache().publish(d, bytes, true);
    sql.prepare("insert into trip_deletion_tombstones values(?,?,'now')").run(...keys);
    expect(await cache().read(d)).toBeNull();
    const remove = files.remove;
    files.remove = () => {
      throw Error("FILE_BUSY");
    };
    await reconcileDocumentCache(db, files, scope);
    expect(copies.size).toBe(1);
    expect(sql.prepare("select * from document_managed_copies").all()).toHaveLength(0);
    files.remove = remove;
    copies.set(randomUUID(), bytes);
    await reconcileDocumentCache(db, files);
    expect(copies.size).toBe(0);
  } finally {
    sql.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
