import { tripCoverAssetIds } from "@/domain/trip/tripCoverAssets";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { migrations } from "../db/migrations";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { captureAccountScope } from "../auth/accountRequestContext";
import { createTripDiscoveryRepository } from "./tripDiscoveryRepository";
vi.mock("../auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));

const accountA = randomUUID();
const accountB = randomUUID();
const idA = randomUUID();
const idB = randomUUID();
const created = "2026-10-13T10:00:00Z";
const sharedDestinations = [
  { destinationId: randomUUID(), displayLabel: "Nelson, New Zealand", source: "MANUAL" as const },
  { destinationId: randomUUID(), displayLabel: "Blenheim, New Zealand", source: "MANUAL" as const },
];
const remote = (id: string, name: string) => ({
  id,
  name,
  destination: null,
  startDate: null,
  endDate: null,
  createdAt: null,
});

it("caches a complete actor snapshot without inventing a local CREATE, and merges stable pending UUIDs", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-trip-discovery-"));
  const path = join(folder, "data.db");
  let sql = new DatabaseSync(path);
  let account = accountA;
  const identity = async () => account;
  const database = () => ({
    async getFirstAsync<T>(query: string, ...args: unknown[]) {
      return (sql.prepare(query).get(...(args as never[])) ?? null) as T | null;
    },
    async getAllAsync<T>(query: string, ...args: unknown[]) {
      return sql.prepare(query).all(...(args as never[])) as T[];
    },
    async runAsync(query: string, ...args: unknown[]) {
      return sql.prepare(query).run(...(args as never[])) as never;
    },
    async withTransactionAsync(work: () => Promise<void>) {
      sql.exec("BEGIN");
      try {
        await work();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  });
  try {
    sql.exec("PRAGMA foreign_keys=ON");
    for (const migration of migrations.filter(({ id }) => id <= 93)) sql.exec(migration.sql);
    sql.prepare("INSERT INTO trip_discovery_snapshots(account_id,refreshed_at) VALUES(?,?)").run(accountA, created);
    sql.prepare("INSERT INTO trip_discovery_summaries(account_id,id,name,destination) VALUES(?,?,?,?)")
      .run(accountA, idB, "Legacy shared trip", "West Coast");
    for (const migration of migrations.filter(({ id }) => id > 93)) sql.exec(migration.sql);
    sql
      .prepare(
        "INSERT INTO local_trip_containers(account_id,id,create_operation_id,name,created_at,updated_at,selected_cover_asset_id) VALUES(?,?,?,?,?,?,?)",
      )
      .run(accountA, idA, randomUUID(), "Local pending", created, created, "city");
    const repo = createTripDiscoveryRepository(database(), identity, () => created);
    expect((await repo.readMerged()).trips.find(({ id }) => id === idB)).toMatchObject({
      id: idB, destination: "West Coast", localStatus: null,
    });
    const sharedTrip = { ...remote(idB, "Shared Trip"), destinations: sharedDestinations, metadataRevision: 4 };
    const scope = await captureAccountScope(identity);
    await repo.replaceSnapshot(scope, [
      remote(idA, "Remote stale"),
      sharedTrip,
    ]);
    expect((await repo.readMerged(idB)).trips.map(({ id }) => id)).toEqual([idB]);
    expect((await repo.readMerged(idA)).trips.map(({ id }) => id)).toEqual([idA]);
    expect(await repo.readMerged()).toEqual({
      cachedAt: created,
      trips: [
        {
          id: idA,
          name: "Local pending",
          destination: null,
          startDate: null,
          endDate: null,
          createdAt: created,
          localStatus: "PENDING_CREATE",
          selectedCoverAssetId: "city",
          selectedCoverAssetIdRaw: "city",
          personalCoverRevision: 1,
          remoteListed: true,
        },
        {
          ...sharedTrip,
          localStatus: null,
          selectedCoverAssetId: null,
          selectedCoverAssetIdRaw: null,
          remoteListed: true,
        },
      ],
    });
    sql
      .prepare(
        "UPDATE local_trip_containers SET selected_cover_asset_id=? WHERE account_id=? AND id=?",
      )
      .run("cultural-oldtown", accountA, idA);
    expect(
      (await repo.readMerged()).trips.find((trip) => trip.id === idA)
        ?.selectedCoverAssetId,
    ).toBe("cultural-oldtown");
    for (const id of tripCoverAssetIds) {
      sql
        .prepare(
          "UPDATE local_trip_containers SET selected_cover_asset_id=? WHERE account_id=? AND id=?",
        )
        .run(id, accountA, idA);
      expect(
        (await repo.readMerged()).trips.find((trip) => trip.id === idA),
      ).toMatchObject({ selectedCoverAssetId: id, selectedCoverAssetIdRaw: id });
    }
    sql
      .prepare(
        "UPDATE local_trip_containers SET selected_cover_asset_id=? WHERE account_id=? AND id=?",
      )
      .run("future-cover-v3", accountA, idA);
    expect((await repo.readMerged()).trips.find((trip) => trip.id === idA)).toMatchObject(
      { selectedCoverAssetId: null, selectedCoverAssetIdRaw: "future-cover-v3" },
    );
    sql.close();
    sql = new DatabaseSync(path);
    expect((await repo.readMerged()).trips.find((trip) => trip.id === idA)).toMatchObject(
      { selectedCoverAssetId: null, selectedCoverAssetIdRaw: "future-cover-v3" },
    );
    sql
      .prepare(
        "UPDATE local_trip_containers SET selected_cover_asset_id=? WHERE account_id=? AND id=?",
      )
      .run("city", accountA, idA);
    expect(sql.prepare("SELECT count(*) AS n FROM sync_operations").get()).toEqual({
      n: 0,
    });
    expect(sql.prepare("SELECT count(*) AS n FROM local_trip_containers").get()).toEqual({
      n: 1,
    });
    account = accountB;
    advanceAccountGeneration();
    expect(await repo.readMerged()).toEqual({ cachedAt: null, trips: [] });
    account = accountA;
    advanceAccountGeneration();
    await expect(repo.replaceSnapshot(scope, [])).rejects.toThrow("Account changed");
    const fresh = await captureAccountScope(identity);
    await expect(
      repo.replaceSnapshot(fresh, [remote(idB, "A"), remote(idB, "B")]),
    ).rejects.toThrow("TRIP_DISCOVERY_DUPLICATE");
    sql.close();
    sql = new DatabaseSync(path);
    expect(
      await createTripDiscoveryRepository(database(), identity).readMerged(),
    ).toMatchObject({
      trips: [
        { id: idA, name: "Local pending", localStatus: "PENDING_CREATE" },
        { ...sharedTrip, localStatus: null },
      ],
    });
    await repo.replaceSnapshot(fresh, []);
    expect(await repo.readMerged()).toMatchObject({
      trips: [{ id: idA, name: "Local pending", remoteListed: false }],
    });
    const unaffected = randomUUID();
    await repo.replaceSnapshot(fresh, [{ ...sharedTrip, name: "Revoked shared" }, remote(unaffected, "Still shared")]);
    const recordScope = sql.prepare(
      "INSERT INTO trip_core_scopes(account_id,trip_id,refresh_generation,access_revision,revoked) VALUES(?,?,1,2,1)",
    );
    recordScope.run(accountA, idA);
    recordScope.run(accountA, idB);
    expect((await repo.readMerged()).trips.map((item) => item.id)).toEqual([unaffected]);
    sql.close();
    sql = new DatabaseSync(path);
    expect((await repo.readMerged()).trips.map((item) => item.id)).toEqual([unaffected]);
    expect(sql.prepare("SELECT count(*) AS n FROM local_trip_containers WHERE account_id=? AND id=?").get(accountA, idA)).toEqual({ n: 1 });
    account = accountB;
    advanceAccountGeneration();
    await repo.replaceSnapshot(await captureAccountScope(identity), [remote(idB, "Still authorized for B")]);
    expect((await repo.readMerged()).trips.map((item) => item.id)).toEqual([idB]);
  } finally {
    sql.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
