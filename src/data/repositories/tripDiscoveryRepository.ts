import { isTripCoverAssetId } from "@/domain/trip/tripCoverAssets";
import type * as SQLite from "expo-sqlite";
import { tripDestinationsSchema } from "@/domain/trip/tripStructuredDestinationContract";
import { canonicalCoreJson } from "@/domain/trip/tripCoreV2Json";
import { createTripMetadataRepository } from "./tripMetadataRepository";
import type { BuiltInTripCoverId } from "@/domain/trip/types";
import {
  tripDiscoverySummarySchema,
  type TripDiscoverySummary,
} from "@/domain/trip/tripDiscoveryContract";
import {
  assertAccountRequestContext,
  captureAccountScope,
  withAccountApplyGate,
  type AccountScope,
} from "../auth/accountRequestContext";
import { requireActiveUserId } from "../auth/authRepository";
import { readInitializedDatabase } from "../db/database";

type Database = Pick<
  SQLite.SQLiteDatabase,
  "getAllAsync" | "getFirstAsync" | "runAsync" | "withTransactionAsync"
>;
type SummaryRow = {
  id: string;
  name: string;
  destination: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string | null;
  destinations_json?: string | null;
  metadata_revision?: number | null;
};
type LocalRow = SummaryRow & {
  accepted_at: string | null;
  selected_cover_asset_id: string | null;
};

export type TripListSummary = Omit<TripDiscoverySummary, "destinations"> & {
  localStatus: "PENDING_CREATE" | "SYNCED" | null;
  selectedCoverAssetId: BuiltInTripCoverId | null;
  readonly selectedCoverAssetIdRaw?: string | null;
  readonly personalCoverRevision?: number;
  remoteListed: boolean;
  destinations?: Readonly<NonNullable<TripDiscoverySummary["destinations"]>>;
};
export type CachedTripList = {
  cachedAt: string | null;
  trips: TripListSummary[];
};

const summary = (row: SummaryRow): TripDiscoverySummary => ({
  id: row.id,
  name: row.name,
  destination: row.destination,
  ...(row.destinations_json == null ? {} : {
    destinations: tripDestinationsSchema.parse(JSON.parse(row.destinations_json)),
  }),
  ...(row.metadata_revision == null ? {} : { metadataRevision: row.metadata_revision }),
  startDate: row.start_date,
  endDate: row.end_date,
  createdAt: row.created_at,
});

// The cache is a read projection, not a local Trip or permission certificate.
export function createTripDiscoveryRepository(
  database: Database,
  account: () => Promise<string>,
  clock = () => new Date().toISOString(),
) {
  async function readRevokedTripIds(scope: AccountScope) {
    await assertAccountRequestContext(scope, account);
    const rows = await database.getAllAsync<{ trip_id: string }>(
      "SELECT trip_id FROM trip_core_scopes WHERE account_id=? AND revoked=1",
      scope.accountId,
    );
    const deleted = await database.getFirstAsync(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='trip_deletion_tombstones'",
    ) ? await database.getAllAsync<{ trip_id: string }>(
      "SELECT trip_id FROM trip_deletion_tombstones WHERE account_id=?",
      scope.accountId,
    ) : [];
    await assertAccountRequestContext(scope, account);
    return new Set([...rows, ...deleted].map(({ trip_id }) => trip_id));
  }
  return {
    readRevokedTripIds,
    async replaceSnapshot(scope: AccountScope, incoming: TripDiscoverySummary[]) {
      if (incoming.length > 1000) throw new Error("TRIP_DISCOVERY_LIMIT");
      const trips = incoming.map((item) => tripDiscoverySummarySchema.parse(item));
      if (new Set(trips.map((item) => item.id)).size !== trips.length)
        throw new Error("TRIP_DISCOVERY_DUPLICATE");
      await withAccountApplyGate(async () => {
        await assertAccountRequestContext(scope, account);
        await database.withTransactionAsync(async () => {
          await database.runAsync(
            "INSERT INTO trip_discovery_snapshots(account_id,refreshed_at) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET refreshed_at=excluded.refreshed_at",
            scope.accountId,
            clock(),
          );
          await database.runAsync(
            "DELETE FROM trip_discovery_summaries WHERE account_id=?",
            scope.accountId,
          );
          for (const item of trips)
            await database.runAsync(
              "INSERT INTO trip_discovery_summaries(account_id,id,name,destination,start_date,end_date,created_at,destinations_json,metadata_revision) VALUES(?,?,?,?,?,?,?,?,?)",
              scope.accountId,
              item.id,
              item.name,
              item.destination,
              item.startDate,
              item.endDate,
              item.createdAt,
              item.destinations === undefined ? null : JSON.stringify(item.destinations),
              item.metadataRevision ?? null,
            );
          await assertAccountRequestContext(scope, account);
        });
      });
    },
    async readMerged(homeTripId?: string): Promise<CachedTripList> {
      const scope = await captureAccountScope(account);
      const snapshot = await database.getFirstAsync<{ refreshed_at: string }>(
        "SELECT refreshed_at FROM trip_discovery_snapshots WHERE account_id=?",
        scope.accountId,
      );
      const tripFilter = homeTripId === undefined ? [] : [homeTripId];
      const remote = snapshot
        ? await database.getAllAsync<SummaryRow>(
            "SELECT id,name,destination,start_date,end_date,created_at,destinations_json,metadata_revision FROM trip_discovery_summaries WHERE account_id=?" +
              (tripFilter.length ? " AND id=?" : ""),
            scope.accountId,
            ...tripFilter,
          )
        : [];
      const local = await database.getAllAsync<LocalRow>(
        "SELECT id,name,destination,start_date,end_date,created_at,accepted_at,selected_cover_asset_id FROM local_trip_containers WHERE account_id=?" +
          (tripFilter.length ? " AND id=?" : ""),
        scope.accountId,
        ...tripFilter,
      );
      await assertAccountRequestContext(scope, account);
      const entries = new Map<string, TripListSummary>();
      for (const row of remote)
        entries.set(row.id, {
          ...summary(row),
          localStatus: null,
          selectedCoverAssetId: null,
          selectedCoverAssetIdRaw: null,
          remoteListed: true,
        });
      for (const row of local)
        entries.set(row.id, {
          ...summary(row), // The local source of truth wins on equal UUID, especially pending CREATE.
          localStatus: row.accepted_at ? "SYNCED" : "PENDING_CREATE",
          selectedCoverAssetId: isTripCoverAssetId(row.selected_cover_asset_id)
            ? row.selected_cover_asset_id
            : null,
          selectedCoverAssetIdRaw: row.selected_cover_asset_id,
          remoteListed: entries.has(row.id),
        });
      if (remote.length) {
        const parents = await database.getAllAsync<{ trip_id: string }>(
          `SELECT trip_id FROM local_trip_metadata_confirmations
           WHERE account_id=? AND source_kind='CREATE_RECEIPT'${tripFilter.length ? " AND trip_id=?" : ""} GROUP BY trip_id`,
          scope.accountId,
          ...tripFilter,
        );
        const metadata = createTripMetadataRepository(database, account, clock);
        for (const parent of parents) {
          const entry = entries.get(parent.trip_id);
          if (!entry || entry.localStatus !== null) continue;
          const retained = await metadata.readRetainedServerParentEditBase(entry.id).catch(() => null);
          await assertAccountRequestContext(scope, account);
          if (!retained) continue;
          if (
            entry.metadataRevision !== undefined &&
            entry.metadataRevision > retained.snapshot.metadataRevision
          ) {
            const confirmed = retained.snapshot.metadata;
            const pending = retained.displayMetadata;
            if (pending === confirmed) continue;
            // Project only fields changed locally over newer Discovery. The pending command keeps its original CAS preimage.
            const destinationsChanged = pending.destination !== confirmed.destination ||
              canonicalCoreJson(pending.destinations) !== canonicalCoreJson(confirmed.destinations);
            const datesChanged = pending.startDate !== confirmed.startDate || pending.endDate !== confirmed.endDate;
            entries.set(entry.id, {
              ...entry,
              ...(destinationsChanged ? { destination: pending.destination, destinations: pending.destinations } : {}),
              ...(entry.id === homeTripId && pending.name !== confirmed.name ? { name: pending.name } : {}),
              ...(entry.id === homeTripId && datesChanged ? { startDate: pending.startDate, endDate: pending.endDate } : {}),
            });
            continue;
          }
          if (entry.id === homeTripId) {
            entries.set(entry.id, { ...entry, ...retained.displayMetadata });
          } else if (entry.destination === retained.snapshot.metadata.destination) {
            // Discovery owns the list's name and dates. Only the structured destination needs its local projection.
            entries.set(entry.id, {
              ...entry,
              destination: retained.displayMetadata.destination,
              destinations: retained.displayMetadata.destinations,
            });
          }
        }
      }
      // Raw personal choices only: this overlay never grants photo-read or write authority.
      const ids = [...entries.keys()];
      for (let start = 0; start < ids.length; start += 250) {
        const chunk = ids.slice(start, start + 250);
        const preferences = await database.getAllAsync<{
          trip_id: string;
          selected_cover_asset_id: string | null;
          selection_revision: number;
        }>(
          `SELECT trip_id,selected_cover_asset_id,selection_revision FROM account_trip_cover_preferences
           WHERE account_id=? AND trip_id IN (${chunk.map(() => "?").join(",")})`,
          scope.accountId,
          ...chunk,
        );
        await assertAccountRequestContext(scope, account);
        for (const preference of preferences) {
          const entry = entries.get(preference.trip_id);
          if (!entry) continue;
          entries.set(preference.trip_id, {
            ...entry,
            selectedCoverAssetIdRaw: preference.selected_cover_asset_id,
            selectedCoverAssetId: isTripCoverAssetId(preference.selected_cover_asset_id)
              ? preference.selected_cover_asset_id
              : null,
            personalCoverRevision: preference.selection_revision,
          });
        }
      }
      // Discovery and retained local rows are display projections. The existing
      // confirmed Core denial still applies if either cached source is older.
      for (const tripId of await readRevokedTripIds(scope)) entries.delete(tripId);
      return {
        cachedAt: snapshot?.refreshed_at ?? null,
        trips: [...entries.values()].sort(
          (a, b) =>
            (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
            a.id.localeCompare(b.id),
        ),
      };
    },
  };
}

export async function readLocalTripDiscoveryRepository() {
  return createTripDiscoveryRepository(
    await readInitializedDatabase(),
    requireActiveUserId,
  );
}

// Explicit authenticated refresh of the existing read projection; no queue or Trip writes.
export async function refreshTripDiscoveryCache(scope: AccountScope) {
  const { createTripDiscoveryTransport, refreshTripDiscovery } =
    await import("../sync/tripDiscoveryTransport");
  return refreshTripDiscovery(
    requireActiveUserId,
    createTripDiscoveryTransport(requireActiveUserId),
    await readLocalTripDiscoveryRepository(),
    scope,
  );
}
