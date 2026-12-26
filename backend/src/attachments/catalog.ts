import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  placement,
  requireRegistered,
  type FileRef,
} from "../../../src/domain/attachmentPolicy";
import { canonicalCoreJson, type Json } from "../../../src/domain/trip/tripCoreV2Json";
import type { CorePgLease } from "../tripCoreV2PgStorage";
import { moveObject, scopeDigest, type Location, type PrivateVolume } from "./volume";

export const intentDigest = (value: Json) =>
  createHash("sha256").update(canonicalCoreJson(value)).digest("hex");
export type Principal = { account: string; client: string; consent: number };
export type Authorize = (
  lease: CorePgLease,
  actor: Principal,
  file: FileRef,
  action: "WRITE" | "READ" | "STATUS",
) => Promise<string>;
export type Transaction = <T>(run: (lease: CorePgLease) => Promise<T>) => Promise<T>;
const rowSchema = z.object({
  id: z.uuid(),
  state: z.enum(["RESERVED", "RECEIVING", "VERIFIED", "BOUND", "REVOKED"]),
  scope: z.string(),
  store: z.string(),
  resource_id: z.uuid(),
  source_version: z.number(),
  actor: z.uuid(),
  intent: z.string(),
  commit_intent: z.string().nullable(),
  receipt_id: z.uuid().nullable(),
  reserved: z.number(),
  expires_at: z.date(),
  lease_until: z.date().nullable(),
  sha256: z.string().nullable(),
  size_bytes: z.number().nullable(),
  media_type: z.string().nullable(),
  location_revision: z.coerce.number().int().positive(),
});
export type Reservation = z.infer<typeof rowSchema>;
export function location(row: Reservation): Location {
  if (!row.size_bytes || !row.media_type || !row.sha256) throw Error("UNVERIFIED");
  return {
    scope: row.scope,
    store: row.store,
    id: row.id,
    revision: row.location_revision,
    size: row.size_bytes,
    mediaType: row.media_type,
    sha256: row.sha256,
  };
}
export type Upload = {
  actor: Principal;
  file: FileRef;
  operation: string;
  intent: string;
  max: number;
};
type Callback = (
  lease: CorePgLease,
  object: Location,
  receiptId: string,
) => Promise<void>;
function assertScope(row: Reservation, input: Upload) {
  if (
    row.state === "REVOKED" ||
    row.intent !== input.intent ||
    row.scope !== scopeDigest(input.file) ||
    row.resource_id !== input.file.resource ||
    row.source_version !== input.file.version ||
    row.reserved !== input.max
  )
    throw Error("OPERATION_CONFLICT");
  return row;
}
export function createAttachmentCatalog(config: {
  transaction: Transaction;
  authorize: Authorize;
  volumes: Record<string, PrivateVolume>;
  policy: Parameters<typeof placement>[1];
  sessionSeconds: number;
}) {
  const { transaction, authorize, volumes } = config;
  if (!Number.isSafeInteger(config.sessionSeconds) || config.sessionSeconds < 1)
    throw Error("SESSION_LIMIT");
  async function lookup(db: CorePgLease, input: Upload, lock = false, status = false) {
    const { actor, file } = input;
    requireRegistered(file);
    await authorize(db, actor, file, status ? "STATUS" : "WRITE");
    const { rows } = await db.query(
      "select * from otr_attachment.objects where actor=$1 and operation_id=$2 and client_id=$3 and consent_generation=$4 and domain=$5" +
        (lock ? " for update" : ""),
      [actor.account, input.operation, actor.client, actor.consent, file.domain],
    );
    return rows.length ? assertScope(rowSchema.parse(rows[0]), input) : null;
  }
  async function capacity(
    db: CorePgLease,
    store: string,
    additional: number,
    exclude?: string,
  ) {
    await db.query("select pg_advisory_xact_lock(hashtextextended($1,1))", [store]);
    const { rows } = await db.query(
      `with allocated as (
       select coalesce(size_bytes,reserved) bytes,state in ('RESERVED','RECEIVING') pending
       from otr_attachment.objects where store=$1 and id is distinct from $3::uuid
         and (state<>'RESERVED' or expires_at>clock_timestamp())
       union all
       select o.size_bytes,true from otr_attachment.copies c
       join otr_attachment.objects o on o.id=c.object_id
       where c.store=$1 and o.store<>c.store and o.id is distinct from $3::uuid
      )
      select coalesce(sum(bytes) filter(where pending),0) pending,
       count(bytes) filter(where pending) tasks
       from otr_attachment.stores s left join allocated on true
       where s.id=$1 and s.writable group by s.id,s.budget
       having s.budget>=coalesce(sum(bytes),0)+$2`,
      [store, additional, exclude ?? null],
    );
    if (!rows.length) throw Error("CAPACITY");
    await volumes[store].assertCapacity(
      Number(rows[0].pending) + additional,
      Number(rows[0].tasks) + 1,
    );
  }
  async function reserve(input: Upload, renew = false) {
    const { file, actor } = input;
    requireRegistered(file);
    if (
      (file.kind === "INBOX" && file.id !== actor.account) ||
      !Number.isSafeInteger(input.max) ||
      input.max < 1 ||
      input.max > (file.domain === "RECEIPT" ? 15 : 12) * 1024 * 1024
    )
      throw Error("UPLOAD_BOUND");
    return transaction(async (db) => {
      await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
        actor.account + input.operation,
      ]);
      const existing = await lookup(db, input, true);
      if (
        existing &&
        renew &&
        existing.state !== "BOUND" &&
        existing.expires_at.getTime() <= Date.now()
      ) {
        await capacity(db, existing.store, input.max, existing.id);
        const { rows } = await db.query(
          `update otr_attachment.objects set expires_at=clock_timestamp()+$2*interval '1 second'
          where id=$1 and expires_at<=clock_timestamp() and (lease_until is null or lease_until<=clock_timestamp()) returning *`,
          [existing.id, config.sessionSeconds],
        );
        if (!rows.length) throw Error("BUSY_OR_EXPIRED");
        return rowSchema.parse(rows[0]);
      }
      if (
        renew &&
        existing?.state === "RECEIVING" &&
        existing.lease_until &&
        existing.lease_until.getTime() > Date.now()
      )
        throw Error("BUSY_OR_EXPIRED");
      if (existing) return existing;
      const scope = scopeDigest(file);
      await db.query(
        "insert into otr_attachment.placements(scope,domain,file_role,store) values($1,$2,$3,$4) on conflict do nothing",
        [scope, file.domain, file.role, placement(file, config.policy)],
      );
      const store = String(
        (
          await db.query(
            "select store from otr_attachment.placements where scope=$1 and domain=$2 and file_role=$3",
            [scope, file.domain, file.role],
          )
        ).rows[0]?.store,
      );
      if (!volumes[store]) throw Error("STORE_CLOSED");
      await capacity(db, store, input.max);
      const { rows } = await db.query(
        `insert into otr_attachment.objects
 (actor,client_id,consent_generation,operation_id,intent,scope,domain,file_role,spec,trip_id,owner_id,resource_id,source_version,store,reserved,expires_at,state)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$1,$11,$12,$13,$14,clock_timestamp()+$15*interval '1 second','RESERVED') returning *`,
        [
          actor.account,
          actor.client,
          actor.consent,
          input.operation,
          input.intent,
          scope,
          file.domain,
          file.role,
          file.spec,
          file.kind === "TRIP" ? file.id : null,
          file.resource,
          file.version,
          store,
          input.max,
          config.sessionSeconds,
        ],
      );
      return rowSchema.parse(rows[0]);
    });
  }
  async function receive(
    input: Upload,
    open: (
      signal: AbortSignal,
    ) => Promise<AsyncIterable<Uint8Array> | Iterable<Uint8Array>>,
    inspect: (bytes: Buffer) => Promise<string>,
    expected?: { size: number; sha256: string },
    recheck?: (lease?: CorePgLease) => Promise<void>,
  ) {
    const token = randomUUID();
    const row = await transaction(async (db) => {
      const current = await lookup(db, input, true);
      if (!current) throw Error("UNKNOWN_OPERATION");
      if (["VERIFIED", "BOUND"].includes(current.state))
        return { ...current, firstAttempt: false };
      await capacity(db, current.store, input.max, current.id);
      const { rows } = await db.query(
        `update otr_attachment.objects set state='RECEIVING',lease=$2,lease_until=clock_timestamp()+interval '2 minutes'
 where id=$1 and expires_at>clock_timestamp() and (state='RESERVED' or lease_until<=clock_timestamp()) returning *`,
        [current.id, token],
      );
      if (!rows.length) throw Error("BUSY_OR_EXPIRED");
      return { ...rowSchema.parse(rows[0]), firstAttempt: current.state === "RESERVED" };
    });
    if (row.state !== "RECEIVING") {
      const saved = location(row);
      if (expected && (saved.size !== expected.size || saved.sha256 !== expected.sha256))
        throw Error("OPERATION_CONFLICT");
      return row;
    }
    const signal = AbortSignal.timeout(90000);
    let publishing = false;
    let loc: Location;
    try {
      const bytes = await open(signal);
      loc = await volumes[row.store].publish(row, bytes, {
        beforeLink: async () => {
          await recheck?.();
          publishing = true;
        },
        max: row.reserved,
        inspect,
        signal,
        ...expected,
      });
    } catch (error) {
      // Only a first attempt known to have stopped before link can release its lease.
      // A recovered RECEIVING operation may already have published an immutable file.
      if (!publishing && row.firstAttempt)
        await transaction(async (db) => {
          await db.query(
            "update otr_attachment.objects set state='RESERVED',lease=null,lease_until=null where id=$1 and lease=$2 and state='RECEIVING'",
            [row.id, token],
          );
        });
      throw error;
    }
    return transaction(async (db) => {
      await authorize(db, input.actor, input.file, "WRITE");
      await recheck?.(db);
      const { rows } = await db.query(
        `update otr_attachment.objects set state='VERIFIED',lease=null,lease_until=null,size_bytes=$3,sha256=$4,media_type=$5,verified_at=clock_timestamp()
 where id=$1 and lease=$2 and state='RECEIVING' and expires_at>clock_timestamp() returning *`,
        [row.id, token, loc.size, loc.sha256, loc.mediaType],
      );
      if (!rows.length) throw Error("STALE_SESSION");
      return rowSchema.parse(rows[0]);
    });
  }
  async function bind(input: Upload, commitIntent: string, commit: Callback) {
    const first = await transaction((db) => lookup(db, input));
    if (!first) throw Error("UNKNOWN_OPERATION");
    if (first.state !== "VERIFIED" && first.state !== "BOUND") throw Error("UNVERIFIED");
    if (first.state === "VERIFIED") await volumes[first.store].read(location(first));
    return transaction(async (db) => {
      const row = await lookup(db, input, true);
      if (!row || row.id !== first.id) throw Error("UNKNOWN_OPERATION");
      if (row.state === "BOUND") {
        if (row.commit_intent !== commitIntent) throw Error("OPERATION_CONFLICT");
        return row;
      }
      if (row.state !== "VERIFIED") throw Error("UNVERIFIED");
      const receipt = randomUUID();
      const { rows } = await db.query(
        `update otr_attachment.objects set state='BOUND',receipt_id=$2,commit_intent=$3,bound_at=clock_timestamp()
 where id=$1 and state='VERIFIED' and expires_at>clock_timestamp() returning *`,
        [row.id, receipt, commitIntent],
      );
      if (!rows.length) throw Error("EXPIRED");
      await commit(db, location(row), receipt);
      return rowSchema.parse(rows[0]);
    });
  }
  async function resolve(actor: Principal, file: FileRef) {
    requireRegistered(file);
    if (file.kind === "INBOX" && actor.account !== file.id) throw Error("UNAVAILABLE");
    return transaction(async (db) => {
      const generation = await authorize(db, actor, file, "READ");
      if (!generation) throw Error("UNAVAILABLE");
      const { rows } = await db.query(
        `select * from otr_attachment.objects where scope=$1 and domain=$2 and resource_id=$3 and source_version=$4 and file_role=$5 and spec=$6 and state='BOUND'`,
        [
          scopeDigest(file),
          file.domain,
          file.resource,
          file.version,
          file.role,
          file.spec,
        ],
      );
      return rows.length ? { ...rowSchema.parse(rows[0]), generation } : null;
    });
  }
  async function read(actor: Principal, file: FileRef) {
    const before = await resolve(actor, file);
    if (!before) throw Error("UNAVAILABLE");
    const bytes = await volumes[before.store].read(location(before));
    const after = await resolve(actor, file);
    if (
      after?.receipt_id !== before.receipt_id ||
      after?.generation !== before.generation
    )
      throw Error("UNAVAILABLE");
    return { bytes, location: location(before) };
  }
  // Operator only. A failed or interrupted copy retains its reservation.
  async function relocate(id: string, revision: number, target: string) {
    if (!Object.hasOwn(volumes, target)) throw Error("STORE_CLOSED");
    const previous = await transaction(async (db) => {
      const { rows } = await db.query(
        "select * from otr_attachment.objects where id=$1 and state='BOUND' and location_revision=$2 for update",
        [id, revision],
      );
      if (!rows.length || rows[0].store === target) throw Error("STALE_LOCATION");
      const from = location(rowSchema.parse(rows[0]));
      await capacity(db, target, from.size, id);
      await db.query(
        "insert into otr_attachment.copies(object_id,store) values ($1,$2),($1,$3) on conflict do nothing",
        [id, target, from.store],
      );
      return from;
    });
    return moveObject(previous, volumes, target, (from, to) =>
      transaction(async (db) => {
        const row = await db.query(
          "select id from otr_attachment.objects where id=$1 and store=$2 and location_revision=$3 and state='BOUND' for update",
          [id, from.store, revision],
        );
        if (!row.rows.length) return false;
        await capacity(db, target, from.size, id);
        const updated = await db.query(
          "update otr_attachment.objects set store=$2,location_revision=$3 where id=$1 and sha256=$4 and size_bytes=$5 returning id",
          [id, target, to.revision, from.sha256, from.size],
        );
        return updated.rows.length === 1;
      }),
    );
  }
  return {
    relocate,
    reserve,
    receive,
    bind,
    resolve,
    read,
    async recover(base: Omit<Upload, "intent">) {
      requireRegistered(base.file);
      return transaction(async (db) => {
        const { rows } = await db.query(
          "select intent from otr_attachment.objects where actor=$1 and operation_id=$2 and client_id=$3 and consent_generation=$4",
          [base.actor.account, base.operation, base.actor.client, base.actor.consent],
        );
        return rows.length
          ? lookup(db, { ...base, intent: String(rows[0].intent) }, false, true)
          : null;
      });
    },
    status: (input: Upload) => transaction((db) => lookup(db, input, false, true)),
  };
}
export type AttachmentCatalog = ReturnType<typeof createAttachmentCatalog>;
