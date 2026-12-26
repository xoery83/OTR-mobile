import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { migrations } from "../db/migrations";
import {
  createJourneyRecapStore,
  materializeJourneyRecap,
  type SavedJourneyRecap,
} from "./journeyRecapRepository";
import { journeyRecapContext, type RecapTripRead } from "./journeyRecapSource";
import type { CoreDatabase } from "./tripCoreV2Repository";

const bindings = vi.hoisted(() => ({
  generation: 1,
  owner: "account",
  database: null as unknown,
}));
vi.mock("../auth/accountGeneration", () => ({
  getAccountGeneration: () => bindings.generation,
}));
vi.mock("../auth/authRepository", () => ({
  readCommittedLocalPrincipal: async () => ({ kind: "ACCOUNT" }),
  requireActiveUserId: async () => bindings.owner,
}));
vi.mock("../db/database", () => ({
  readInitializedDatabase: async () => bindings.database,
}));

const tripId = "trip",
  accountId = "account";
const scope = { tripId, accountId, generation: 1 };
const root = {
  id: tripId,
  name: "Synthetic Recap",
  startDate: "2026-12-01",
  endDate: "2026-12-03",
};
const context = { scope, sourceStamp: "revision-a" };
const empty: SavedJourneyRecap = {
  schema: 1,
  rules: 1,
  generatedAt: "2026-12-04T02:00:00Z",
  facts: {
    calendar: { start: root.startDate, end: root.endDate, days: 3 },
    participantCount: null,
    itemCount: 0,
    counts: { activity: 0, flight: 0, stay: 0, car: 0, transport: 0 },
    footprint: { mode: "none" },
  },
};
function openFixture(filename: string) {
  const sqlite = new DatabaseSync(filename);
  const db = {
    getFirstAsync: async (sql: string, ...args: never[]) =>
      sqlite.prepare(sql).get(...args) ?? null,
    runAsync: async (sql: string, ...args: never[]) => sqlite.prepare(sql).run(...args),
    withTransactionAsync: async (task: () => Promise<void>) => {
      sqlite.exec("BEGIN");
      try {
        await task();
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as CoreDatabase;
  return { sqlite, db };
}
function seed(sqlite: DatabaseSync) {
  sqlite.exec(`CREATE TABLE trip_core_scopes (account_id TEXT, trip_id TEXT, access_revision INTEGER, revoked INTEGER);
    CREATE TABLE trip_deletion_tombstones (account_id TEXT, trip_id TEXT);
    CREATE TABLE unrelated (id TEXT);`);
  sqlite.exec(migrations.find((migration) => migration.id === 96)!.sql);
}
function trustedSource(): RecapTripRead {
  return {
    scope,
    localManualStatus: "NONE",
    localManual: null,
    observed: {
      sourceStatus: "CURRENTLY_MATCHES_SOURCE",
      projection: {
        version: 2,
        ...scope,
        source: {
          epoch: "epoch",
          revision: "1",
          accessRevision: 1,
          actorPersonBindingHash: "actor",
          participatingRosterHash: "roster",
          manifestSha256: "manifest",
          authority: "SERVER_ACCEPTED",
          serverGeneration: 1,
        },
        items: [],
        events: [],
        flightFacts: {},
      },
    },
  } as unknown as RecapTripRead;
}
it("reads the same durable recap on restart and across a changed source, with account isolation", async () => {
  bindings.generation = 1;
  bindings.owner = accountId;
  const dir = mkdtempSync(join(tmpdir(), "otr-recap-test-")),
    filename = join(dir, "test.sqlite");
  const initial = openFixture(filename);
  seed(initial.sqlite);
  const owner = async () => bindings.owner;
  try {
    const store = createJourneyRecapStore(initial.db, owner);
    await store.save(context, empty, await store.databaseRevision());
  } finally {
    initial.sqlite.close();
  }
  const revived = openFixture(filename);
  try {
    const store = createJourneyRecapStore(revived.db, owner);
    bindings.generation++;
    const next = { ...scope, generation: bindings.generation };
    expect(await store.read(next)).toEqual(empty);
    bindings.owner = "other";
    await expect(store.read(next)).rejects.toThrow();
    expect(
      await store.read({ ...next, accountId: "other" }),
    ).toBeNull();
    bindings.owner = accountId;
    const newerSource = journeyRecapContext(trustedSource(), { ...root, endDate: "2026-12-05" })!;
    expect(newerSource.sourceStamp).not.toBe(context.sourceStamp);
    expect(await store.read(next)).toEqual(empty);
    revived.sqlite.exec(
      "UPDATE local_journey_recaps SET snapshot_json='{broken'",
    );
    expect(await store.read(next)).toBeNull();
  } finally {
    revived.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("rejects a write after a concurrent revision and clears rows when the trip is deleted or revoked", async () => {
  bindings.generation = 1;
  bindings.owner = accountId;
  const { sqlite, db } = openFixture(":memory:");
  try {
    seed(sqlite);
    const store = createJourneyRecapStore(db, async () => accountId);
    const firstRevision = await store.databaseRevision();
    sqlite.exec("INSERT INTO unrelated VALUES ('concurrent')");
    await expect(store.save(context, empty, firstRevision)).rejects.toThrow(
      "RECAP_SOURCE_CHANGED",
    );
    await store.save(context, empty, await store.databaseRevision());
    sqlite.exec(
      "INSERT INTO trip_core_scopes VALUES ('account','trip',1,0); UPDATE trip_core_scopes SET revoked=1;",
    );
    expect(await store.read(scope)).toBeNull();
    await expect(
      store.save(context, empty, await store.databaseRevision()),
    ).rejects.toThrow("RECAP_SOURCE_CHANGED");
    sqlite.exec("UPDATE trip_core_scopes SET revoked=0;");
    await store.save(context, empty, await store.databaseRevision());
    sqlite.exec("INSERT INTO trip_deletion_tombstones VALUES ('account','trip');");
    expect(await store.read(scope)).toBeNull();
  } finally {
    sqlite.close();
  }
});
it("attests Core and manual independently and treats certificate reinstall as the same source", () => {
  const read = trustedSource();
  const baseline = journeyRecapContext(read, root)!;
  const projection = read.observed!.projection;
  if (projection.version !== 2) throw Error("FIXTURE");
  projection.source.serverGeneration = 2;
  expect(journeyRecapContext(read, root)).toEqual(baseline);
  projection.source.accessRevision = 2;
  expect(journeyRecapContext(read, root)?.sourceStamp).not.toBe(baseline.sourceStamp);
  read.localManualStatus = "UNAVAILABLE";
  expect(journeyRecapContext(read, root)).toBeNull();
  read.localManualStatus = "AVAILABLE";
  read.localManual = {
    scope,
    source: { fingerprint: "manual" },
  } as RecapTripRead["localManual"];
  expect(journeyRecapContext(read, root)).toBeTruthy();
  const first = journeyRecapContext(read, root)?.sourceStamp;
  read.localManual!.source.fingerprint = "manual-change";
  expect(journeyRecapContext(read, root)?.sourceStamp).not.toBe(first);
});
it("shares simultaneous explicit generation and preserves a single result", async () => {
  bindings.generation = 1;
  bindings.owner = accountId;
  const { sqlite, db } = openFixture(":memory:");
  bindings.database = db;
  try {
    seed(sqlite);
    const read = trustedSource();
    const current = journeyRecapContext(read, root)!;
    const readSource = vi.fn().mockResolvedValue({ read, root });
    const first = materializeJourneyRecap(current, readSource);
    expect(materializeJourneyRecap(current, readSource)).toBe(first);
    expect(await first).toMatchObject({ rules: 2, facts: { itemCount: 0 } });
    expect(readSource).toHaveBeenCalledTimes(2);
    expect(
      await createJourneyRecapStore(db, async () => accountId).read(current.scope),
    ).toEqual(await first);
  } finally {
    sqlite.close();
  }
});

it("retains the saved recap when the source changes mid-regeneration, then replaces it on success", async () => {
  bindings.generation = 1;
  bindings.owner = accountId;
  const { sqlite, db } = openFixture(":memory:");
  bindings.database = db;
  try {
    seed(sqlite);
    const store = createJourneyRecapStore(db, async () => accountId);
    await store.save(context, empty, await store.databaseRevision());
    const read = trustedSource();
    const changedRoot = { ...root, endDate: "2026-12-05" };
    const next = journeyRecapContext(read, changedRoot)!;
    const readSource = vi.fn().mockResolvedValueOnce({ read, root: changedRoot })
      .mockResolvedValueOnce({ read, root });
    await expect(materializeJourneyRecap(next, readSource)).rejects.toThrow("RECAP_SOURCE_CHANGED");
    expect(await store.read(scope)).toEqual(empty);
    const replacement = await materializeJourneyRecap(next, async () => ({ read, root: changedRoot }));
    expect(replacement.facts.calendar?.days).toBe(5);
    expect(await store.read(scope)).toEqual(replacement);
  } finally {
    sqlite.close();
  }
});
