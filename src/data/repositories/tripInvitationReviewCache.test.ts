import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, it } from "vitest";
import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import { tripInvitationReviewsMigration } from "@/data/db/migrations/tripInvitationReviews";
import { createTripInvitationReviewCache } from "./tripInvitationReviewCache";

it("cold-reads only the current account's complete trip review summary and clears revoked, expired and resolved requests", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`CREATE TABLE trip_core_scopes (account_id TEXT, trip_id TEXT, revoked INTEGER);
      ${tripInvitationReviewsMigration.sql}`);
    const db = {
      getFirstAsync: async <T>(sql: string, ...params: SQLInputValue[]) =>
        (sqlite.prepare(sql).get(...params) as T | undefined) ?? null,
      getAllAsync: async <T>(sql: string, ...params: SQLInputValue[]) =>
        sqlite.prepare(sql).all(...params) as T[],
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
    let account = "owner";
    const cache = () => createTripInvitationReviewCache(db as Parameters<typeof createTripInvitationReviewCache>[0], async () => account);
    const scope = { accountId: account, tripId: "trip", generation: getAccountGeneration() };
    const live = { requestId: "live", expiresAt: Date.now() + 60_000 };
    const past = { requestId: "past", expiresAt: Date.now() - 60_000 };

    expect(await cache().replace(scope, [live, past], () => true)).toEqual([live]);
    expect(await cache().read(scope)).toEqual([live]);
    expect(await cache().read({ ...scope, tripId: "another" })).toEqual([]);
    expect(await cache().replace(scope, [], () => false)).toBeNull();
    expect(await cache().read(scope)).toEqual([live]);

    await cache().remove(scope, live.requestId);
    expect(await cache().read(scope)).toEqual([]);
    await cache().replace(scope, [live], () => true);
    sqlite.prepare("INSERT INTO trip_core_scopes VALUES(?,?,1)").run(scope.accountId, scope.tripId);
    expect(await cache().read(scope)).toEqual([]);
    expect(await cache().replace(scope, [live], () => true)).toEqual([]);

    account = "other";
    advanceAccountGeneration();
    await expect(cache().read(scope)).rejects.toThrow();
    expect(await cache().read({ ...scope, accountId: account, generation: getAccountGeneration() })).toEqual([]);
  } finally {
    sqlite.close();
  }
});
