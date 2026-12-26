import { z } from "zod";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { readCommittedLocalPrincipal, requireActiveUserId } from "../auth/authRepository";
import { readInitializedDatabase } from "../db/database";
import {
  journeyRecapContext,
  type JourneyRecapContext,
  type RecapTripRead,
} from "./journeyRecapSource";
import type { CoreDatabase } from "./tripCoreV2Repository";
import type { SnapshotTripFacts } from "@/domain/trip/journeySnapshot";
import { generateJourneyRecap, recapFactsSchema } from "@/domain/trip/journeyRecap";

const snapshotSchema = z.object({
  schema: z.literal(1),
  rules: z.union([z.literal(1), z.literal(2)]),
  generatedAt: z.string().datetime(),
  facts: recapFactsSchema,
});
export type SavedJourneyRecap = z.infer<typeof snapshotSchema>;
type Row = { source_stamp: string; snapshot_json: string };
type Revision = { local_writes: number; other_writes: number };
export function createJourneyRecapStore(db: CoreDatabase, owner: () => Promise<string>) {
  const readRow = (scope: AccountRequestContext) =>
    db.getFirstAsync<Row>(
      `SELECT source_stamp,snapshot_json FROM local_journey_recaps AS recap
        WHERE recap.account_id=? AND recap.trip_id=?
          AND NOT EXISTS (SELECT 1 FROM trip_deletion_tombstones AS tombstone
            WHERE tombstone.account_id=recap.account_id AND tombstone.trip_id=recap.trip_id)
          AND NOT EXISTS (SELECT 1 FROM trip_core_scopes AS scope
            WHERE scope.account_id=recap.account_id AND scope.trip_id=recap.trip_id AND scope.revoked=1)`,
      scope.accountId,
      scope.tripId,
    );
  const databaseRevision = async () => {
    const row = await db.getFirstAsync<Revision>(
      "SELECT total_changes() AS local_writes,data_version AS other_writes FROM pragma_data_version",
    );
    if (!row) throw Error("RECAP_DATABASE_VERSION_UNAVAILABLE");
    return JSON.stringify(row);
  };
  return {
    databaseRevision,
    async read(scope: AccountRequestContext) {
      await assertAccountRequestContext(scope, owner);
      const row = await readRow(scope);
      await assertAccountRequestContext(scope, owner);
      if (!row) return null;
      // The saved Recap is a snapshot. Current source revisions only qualify a replacement.
      try {
        const result = snapshotSchema.safeParse(JSON.parse(row.snapshot_json));
        return result.success ? result.data : null;
      } catch {
        return null;
      }
    },
    async save(
      { scope, sourceStamp }: JourneyRecapContext,
      snapshot: SavedJourneyRecap,
      revision: string,
    ) {
      const snapshotJson = JSON.stringify(snapshotSchema.parse(snapshot));
      await withAccountApplyGate(async () => {
        await assertAccountRequestContext(scope, owner);
        await db.withTransactionAsync(async () => {
          if (revision !== (await databaseRevision()))
            throw Error("RECAP_SOURCE_CHANGED");
          await db.runAsync(
            `INSERT INTO local_journey_recaps (account_id,trip_id,source_stamp,snapshot_json)
             SELECT ?,?,?,? WHERE NOT EXISTS (
               SELECT 1 FROM trip_deletion_tombstones WHERE account_id=? AND trip_id=?
             ) AND NOT EXISTS (
               SELECT 1 FROM trip_core_scopes WHERE account_id=? AND trip_id=? AND revoked=1
             )
             ON CONFLICT(account_id,trip_id) DO UPDATE SET source_stamp=excluded.source_stamp,
               snapshot_json=excluded.snapshot_json`,
            scope.accountId,
            scope.tripId,
            sourceStamp,
            snapshotJson,
            scope.accountId,
            scope.tripId,
            scope.accountId,
            scope.tripId,
          );
          const committed = await readRow(scope);
          if (
            committed?.source_stamp !== sourceStamp ||
            committed.snapshot_json !== snapshotJson
          )
            throw Error("RECAP_SOURCE_CHANGED");
          await assertAccountRequestContext(scope, owner);
        });
      });
    },
  };
}

export async function readJourneyRecapStore() {
  if ((await readCommittedLocalPrincipal())?.kind === "GUEST") {
    const { openGuestLocalWorkspace } = await import("../auth/guestLocalWorkspace");
    return (await openGuestLocalWorkspace()).journeyRecap;
  }
  return createJourneyRecapStore(await readInitializedDatabase(), requireActiveUserId);
}

type Source = { read: RecapTripRead; root: SnapshotTripFacts };
function sameSource(expected: JourneyRecapContext, source: Source | null) {
  const context = source && journeyRecapContext(source.read, source.root);
  return (
    context &&
    context.scope.accountId === expected.scope.accountId &&
    context.scope.generation === expected.scope.generation &&
    context.scope.tripId === expected.scope.tripId &&
    context.sourceStamp === expected.sourceStamp
  );
}

const inFlight = new Map<string, Promise<SavedJourneyRecap>>();
export function materializeJourneyRecap(
  expected: JourneyRecapContext,
  readSource: () => Promise<Source | null>,
  qualifiedHomeSource?: Source,
) {
  const { scope, sourceStamp } = expected;
  const key = JSON.stringify([
    scope.accountId,
    scope.generation,
    scope.tripId,
    sourceStamp,
  ]);
  const existing = inFlight.get(key);
  if (existing) return existing;
  const promise = (async () => {
    const source =
      qualifiedHomeSource && sameSource(expected, qualifiedHomeSource)
        ? qualifiedHomeSource
        : await readSource();
    if (!source || !sameSource(expected, source)) throw Error("RECAP_SOURCE_CHANGED");
    const observed = source.read.observed?.projection;
    const projection = observed?.version === 2 ? observed : null;
    const manual = source.read.localManual;
    const facts = await generateJourneyRecap(
      source.root,
      [
        ...(projection?.items ?? []).filter(
          (item) => !manual?.hasPendingItem(item.itemId),
        ),
        ...(manual?.items ?? []),
      ],
      projection?.participatingPersonCount ?? null,
    );
    const store = await readJourneyRecapStore();
    // Capture the SQLite write revisions before validating the latest authorized
    // projection. The gate and transaction reject any intervening mutation even
    // if it happens after that full validation, without reprojecting under a lock.
    const revision = await store.databaseRevision();
    if (!sameSource(expected, await readSource())) throw Error("RECAP_SOURCE_CHANGED");
    const saved: SavedJourneyRecap = {
      schema: 1,
      rules: 2,
      generatedAt: new Date().toISOString(),
      facts,
    };
    await store.save(expected, saved, revision);
    return saved;
  })().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}
