import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import { tripInvitationCacheMigration, tripInvitationManagementCacheMigration } from "@/data/db/migrations/tripInvitationCache";
import { createTripInvitationSharingCache } from "./tripInvitationSharingCache";

const connections: DatabaseSync[] = [];
afterEach(() => { for (const conn of connections.splice(0)) conn.close(); });

function fixture(latest = true) {
  const sqlite = new DatabaseSync(":memory:");
  connections.push(sqlite);
  sqlite.exec(`CREATE TABLE trip_core_scopes (account_id TEXT, trip_id TEXT, revoked INTEGER);
    ${tripInvitationCacheMigration.sql}`);
  if (latest) sqlite.exec(tripInvitationManagementCacheMigration.sql);
  const db = {
    getFirstAsync: async <T>(sql: string, ...params: SQLInputValue[]) =>
      (sqlite.prepare(sql).get(...params) as T | undefined) ?? null,
    getAllAsync: async <T>(sql: string, ...params: SQLInputValue[]) => sqlite.prepare(sql).all(...params) as T[],
    runAsync: async (sql: string, ...params: SQLInputValue[]) => {
      const result = sqlite.prepare(sql).run(...params);
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    withTransactionAsync: async (task: () => Promise<void>) => {
      sqlite.exec("BEGIN");
      try { await task(); sqlite.exec("COMMIT"); }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
  };
  let accountId = randomUUID();
  let now = Date.parse("2026-12-03T00:00:00Z");
  const cache = () => createTripInvitationSharingCache(db as Parameters<typeof createTripInvitationSharingCache>[0], async () => accountId, () => now);
  const tripId = randomUUID();
  const context = () => ({ accountId, tripId, generation: getAccountGeneration() });
  const open = {
    accountId, tripId, inviteId: randomUUID(), issueOperationId: randomUUID(),
    status: "OPEN" as const, revision: 1, maxUses: null, token: "synthetic+invite", expiresAt: "2026-12-10T00:00:00Z",
  };
  return {
    cache, context, open, sqlite,
    leaveAccount() { accountId = randomUUID(); advanceAccountGeneration(); },
    advanceClock(value: string) { now = Date.parse(value); },
  };
}

it("reads a durable scope-bound share URL without a network dependency and stops serving it at expiry", async () => {
  const f = fixture();
  await f.cache().apply(f.context(), f.open);
  const cold = f.cache();
  expect(await cold.read(f.context())).toMatchObject({
    inviteId: f.open.inviteId, status: "OPEN", url: expect.stringContaining("synthetic%2Binvite"),
  });
  f.advanceClock(f.open.expiresAt);
  expect(await cold.read(f.context())).toMatchObject({ status: "EXPIRED", url: null });
  expect(await cold.read({ ...f.context(), tripId: randomUUID() })).toBeNull();
});

it("tombstones a closed invitation and ignores an older asynchronous open response", async () => {
  const f = fixture();
  await f.cache().apply(f.context(), f.open);
  const { token: _token, ...identity } = f.open;
  await f.cache().apply(f.context(), { ...identity, status: "CLOSED", revision: 2 });
  await f.cache().apply(f.context(), f.open);
  expect(await f.cache().read(f.context())).toMatchObject({ status: "CLOSED", url: null });
  const replacement = { ...f.open, inviteId: randomUUID(), issueOperationId: randomUUID(), revision: 3, expiresAt: null };
  await f.cache().apply(f.context(), replacement);
  await expect(f.cache().apply(f.context(), { ...replacement, token: "conflicting" }))
    .rejects.toThrow("TRIP_INVITATION_SNAPSHOT_REVISION_MISMATCH");
  expect(await f.cache().read(f.context())).toMatchObject({ status: "OPEN", inviteId: replacement.inviteId, expiresAt: null });
});

it("refuses mismatched accounts and erases a late response for a revoked Trip", async () => {
  const f = fixture(), old = f.context();
  await f.cache().apply(old, f.open);
  f.sqlite.prepare("INSERT INTO trip_core_scopes VALUES(?,?,1)").run(old.accountId, old.tripId);
  expect(await f.cache().read(old)).toBeNull();
  await f.cache().apply(old, { ...f.open, revision: 2 });
  expect(f.sqlite.prepare("SELECT count(*) AS count FROM trip_invitation_sharing_cache").get()?.count).toBe(0);
  f.leaveAccount();
  await expect(f.cache().apply(old, f.open)).rejects.toThrow();
  await expect(async () => f.cache().apply(f.context(), f.open)).rejects.toThrow("TRIP_INVITATION_SNAPSHOT_SCOPE_MISMATCH");
});


it("retains pending readback after acceptance and promotes only the fresh server revision", async () => {
  const f = fixture(), scope = f.context();
  const first = f.cache();
  await first.markAcceptedForRefresh(scope, f.open.inviteId, f.open.issueOperationId, null, false);
  expect(await f.cache().openTrips(scope)).toEqual([scope.tripId]);
  expect(await f.cache().read(scope)).toBeNull();
  await first.apply(scope, f.open);
  expect(await f.cache().read(scope)).toMatchObject({ status: "OPEN", revision: 1 });
  const replacement = { ...f.open, inviteId: randomUUID(), issueOperationId: randomUUID(), revision: 3 };
  await first.markAcceptedForRefresh(scope, replacement.inviteId, replacement.issueOperationId, f.open.inviteId, false);
  await first.apply(scope, f.open);
  expect(await f.cache().read(scope)).toBeNull();
  await first.apply(scope, replacement);
  expect(await f.cache().read(scope)).toMatchObject({ status: "OPEN", revision: 3, inviteId: replacement.inviteId });
});


it("does not erase a newer invitation while recovering an earlier close or reset receipt", async () => {
  const f = fixture(), scope = f.context(), cache = f.cache();
  const current = { ...f.open, inviteId: randomUUID(), issueOperationId: randomUUID(), revision: 6 };
  await cache.apply(scope, current);
  await cache.markAcceptedForRefresh(scope, f.open.inviteId, randomUUID(), f.open.inviteId, true);
  await cache.markAcceptedForRefresh(scope, randomUUID(), randomUUID(), f.open.inviteId, false);
  expect(await cache.read(scope)).toMatchObject({ status: "OPEN", inviteId: current.inviteId });
  await cache.markAcceptedForRefresh(scope, current.inviteId, current.issueOperationId, f.open.inviteId, false);
  expect(await cache.read(scope)).toMatchObject({ status: "OPEN", inviteId: current.inviteId });
});


it.each([true, false])("discards an older read of the retired link even with a later metadata revision (close=%s)", async closed => {
  const f = fixture(), scope = f.context(), cache = f.cache();
  await cache.apply(scope, f.open);
  const acceptedInviteId = closed ? f.open.inviteId : randomUUID();
  const operationId = randomUUID();
  await cache.markAcceptedForRefresh(scope, acceptedInviteId, operationId, f.open.inviteId, closed);
  const oldRead = { ...f.open, revision: 3 };
  expect(await cache.apply(scope, oldRead)).toBe(false);
  expect(await f.cache().read(scope)).toBeNull();
  if (closed) {
    const { token: _token, ...identity } = f.open;
    await cache.apply(scope, { ...identity, status: "CLOSED", revision: 5 });
    expect(await f.cache().read(scope)).toMatchObject({ status: "CLOSED", url: null });
  } else {
    await cache.apply(scope, { ...f.open, inviteId: acceptedInviteId, issueOperationId: operationId, revision: 5 });
    expect(await f.cache().read(scope)).toMatchObject({ status: "OPEN", inviteId: acceptedInviteId });
  }
});

it("retains the current invitation for another manager and discards the obsolete cached URL", async () => {
  const f = fixture(), scope = f.context();
  await f.cache().apply(scope, f.open);
  const replacement = {
    ...f.open, inviteId: randomUUID(), issueOperationId: randomUUID(), revision: 2,
  };
  const { token: _token, ...metadata } = replacement;
  await f.cache().apply(scope, { ...metadata, managementOnly: true });
  await f.cache().apply(scope, f.open);
  expect(await f.cache().read(scope)).toMatchObject({
    inviteId: replacement.inviteId, revision: 2, status: "OPEN", url: null,
  });
});

it("preserves an existing URL and a pending close tombstone when the device upgrades", async () => {
  const f = fixture(false), scope = f.context();
  const cache = f.cache();
  await cache.apply(scope, f.open);
  const pending = { ...scope, tripId: randomUUID() }, oldInviteId = randomUUID();
  await cache.markAcceptedForRefresh(pending, oldInviteId, randomUUID(), oldInviteId, true);
  const rows = () => f.sqlite.prepare("SELECT * FROM trip_invitation_sharing_cache ORDER BY trip_id").all();
  const before = rows();
  f.sqlite.exec(tripInvitationManagementCacheMigration.sql);
  expect(rows()).toEqual(before);
  expect(await f.cache().read(pending)).toBeNull();
  expect(await f.cache().read(scope)).toMatchObject({ inviteId: f.open.inviteId, url: expect.any(String) });
});
