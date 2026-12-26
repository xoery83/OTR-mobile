import type * as SQLite from "expo-sqlite";
import {
  captureAccountScope,
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  withAccountApplyGate,
  type AccountScope,
} from "../auth/accountRequestContext";
import {
  readCommittedLocalPrincipal,
  requireActiveUserId,
  requireCommittedGuestPrincipal,
} from "../auth/authRepository";
import type { GuestLocalWorkspace } from "../auth/guestLocalWorkspace";
import { getAccountGeneration } from "../auth/accountGeneration";
import type { LocalManualRead } from "./tripLocalManualReadRepository";
import { readInitializedDatabase } from "../db/database";
import {
  createTripCoreV2Repository,
  type CoreAcceptedSnapshot,
} from "./tripCoreV2Repository";
import { tripCoreSha256Hex } from "./tripCoreSha256";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { projectCoreItem } from "@/domain/trip/tripCoreV2Views";
import {
  matchSearchItem,
  matchSearchTrip,
  type SearchInput,
  type SearchItem,
  type SearchResult,
  type SearchTrip,
} from "@/domain/trip/tripSearch";

type Database = Pick<
  SQLite.SQLiteDatabase,
  "getFirstAsync" | "getAllAsync" | "withTransactionAsync"
>;
type Core = Pick<
  ReturnType<typeof createTripCoreV2Repository>,
  "captureContext" | "acceptedSnapshot"
> & Partial<Pick<
  ReturnType<typeof createTripCoreV2Repository>,
  "manualReadSnapshot" | "readAcceptedSnapshotWithinTransaction"
>>;
export type SearchProof = {
  scope: AccountScope;
  tripId: string;
  fingerprint: string;
  metadataFingerprint: string;
  inventory: string;
  includesItems: boolean;
};
export type SearchCursor = {
  scope: AccountScope;
  key: string;
  afterTrip: string;
  within: { tripId: string; afterItem: string; fingerprint: string } | null;
};
export type SearchPage = {
  scope: AccountScope;
  key: string;
  inventory: string;
  results: SearchResult[];
  proofs: SearchProof[];
  cursor: SearchCursor | null;
};
// Account-local metadata only. Matching this cache is not Item admission. The
// local Trip source wins; a remote summary exists only with its accepted cache.
const roots = `WITH roots AS (
 SELECT id,name,destination,start_date,end_date FROM local_trip_containers l WHERE account_id=?
 AND NOT EXISTS(SELECT 1 FROM trip_deletion_tombstones x WHERE x.account_id=l.account_id AND x.trip_id=l.id)
 UNION ALL SELECT d.id,d.name,d.destination,d.start_date,d.end_date FROM trip_discovery_summaries d
 WHERE d.account_id=?
 AND NOT EXISTS(SELECT 1 FROM trip_deletion_tombstones x WHERE x.account_id=d.account_id AND x.trip_id=d.id)
 AND EXISTS(SELECT 1 FROM trip_discovery_snapshots s WHERE s.account_id=d.account_id)
 AND NOT EXISTS(SELECT 1 FROM local_trip_containers l WHERE l.account_id=d.account_id AND l.id=d.id))`;
const certificateFields =
  "epoch,revision,access_revision,applied_generation,actor_person_binding_hash,roster_hash,manifest_sha256,ordinary_order_version,business_version,read_version,temporal_version,complete";

type SearchSource = {
  inventory(scope: AccountScope): Promise<string>;
  roots(scope: AccountScope, after: string, tripId: string | null): Promise<SearchTrip[]>;
  metadata(
    scope: AccountScope,
    tripId: string,
  ): Promise<{
    trip: SearchTrip | null;
    certificate: CoreAcceptedSnapshot["certificate"] | null;
    revoked: boolean;
    fingerprint: string;
    mayHaveLocal: boolean;
  }>;
  accepted?(scope: AccountScope, tripId: string, includesItems: boolean): Promise<CoreAcceptedSnapshot | null>;
  pendingDeletions?(scope: AccountScope, tripId: string): Promise<readonly string[]>;
  local?(tripId: string): Promise<LocalManualRead | null>;
  validateAccountFence?(
    proofs: readonly SearchProof[],
    corpus?: Pick<SearchPage, "scope" | "inventory">,
  ): Promise<boolean>;
};
const itemFamilies = ["P1", "P2", "P3", "P4", "P5", "P6"] as const;

function searchFingerprint(metadata: string, local: string | null, deletions: readonly string[]) {
  return JSON.stringify([metadata, local, deletions]);
}

export function createTripSearchRepository(
  database: Database,
  core: Core,
  account: () => Promise<string>,
) {
  async function inventory(scope: AccountScope) {
    return JSON.stringify(
      await database.getFirstAsync(
        "SELECT (SELECT count(*) FROM local_trip_containers WHERE account_id=?) local_count,(SELECT max(updated_at) FROM local_trip_containers WHERE account_id=?) local_updated,(SELECT refreshed_at FROM trip_discovery_snapshots WHERE account_id=?) discovery_refreshed",
        scope.accountId,
        scope.accountId,
        scope.accountId,
      ),
    );
  }
  async function root(scope: AccountScope, tripId: string) {
    return database.getFirstAsync<SearchTrip>(
      roots + " SELECT * FROM roots WHERE id=?",
      scope.accountId,
      scope.accountId,
      tripId,
    );
  }
  async function listRoots(scope: AccountScope, after: string, tripId: string | null) {
    return database.getAllAsync<SearchTrip>(
      roots +
        " SELECT * FROM roots WHERE id>? AND (? IS NULL OR id=?) ORDER BY id LIMIT 10",
      scope.accountId,
      scope.accountId,
      after,
      tripId,
      tripId,
    );
  }
  async function metadata(scope: AccountScope, tripId: string) {
    const trip = await root(scope, tripId);
    const certificate = await database.getFirstAsync<CoreAcceptedSnapshot["certificate"]>(
      `SELECT ${certificateFields} FROM trip_core_read_certificates WHERE account_id=? AND trip_id=?`,
      scope.accountId,
      tripId,
    );
    const fence = await database.getFirstAsync<{
      access_revision: number;
      revoked: number;
      refresh_generation: number;
    }>(
      "SELECT access_revision,revoked,refresh_generation FROM trip_core_scopes WHERE account_id=? AND trip_id=?",
      scope.accountId,
      tripId,
    );
    return {
      trip,
      certificate,
      revoked: !!fence?.revoked,
      fingerprint: JSON.stringify([trip, certificate, fence]),
      mayHaveLocal: false,
    };
  }
  async function pendingDeletionsWithinTransaction(scope: AccountScope, tripId: string) {
    if (!core.readAcceptedSnapshotWithinTransaction || !core.manualReadSnapshot) return [];
    const pending = await database.getFirstAsync(
      `SELECT 1 FROM trip_core_pending_intents
       WHERE account_id=? AND trip_id=? AND reconciled_revision IS NULL
         AND state IN ('BLOCKED','PENDING','IN_FLIGHT','APPLIED')
         AND json_extract(canonical_intent_text, '$.command')='DELETE_ITEM'
       LIMIT 1`,
      scope.accountId,
      tripId,
    );
    if (!pending) return [];
    const context = { ...scope, tripId };
    const accepted = await core.readAcceptedSnapshotWithinTransaction(context);
    if (!accepted) return [];
    const { graph, predictedIds } = await core.manualReadSnapshot(context, accepted.actor, true);
    return graph.itinerary_events.flatMap((row) =>
      typeof row.id === "string" && row.hidden_at && predictedIds.has(row.id)
        ? [row.id]
        : [],
    ).sort();
  }
  return createSearchReader(
    {
      inventory,
      roots: listRoots,
      metadata,
      async pendingDeletions(scope, tripId) {
        return withAccountApplyGate(async () => {
          let deletions: string[] = [];
          await database.withTransactionAsync(async () => {
            deletions = await pendingDeletionsWithinTransaction(scope, tripId);
          });
          return deletions;
        });
      },
      async validateAccountFence(proofs, corpus) {
        return withAccountApplyGate(async () => {
          let valid = true;
          const inventories = new Map<string, string>();
          await database.withTransactionAsync(async () => {
            if (corpus) {
              await assertAccountRequestContext(corpus.scope, account);
              if ((await inventory(corpus.scope)) !== corpus.inventory) valid = false;
            }
            for (const proof of proofs) {
              await assertAccountRequestContext(proof.scope, account);
              const key = JSON.stringify(proof.scope);
              if (!inventories.has(key)) inventories.set(key, await inventory(proof.scope));
              const { fingerprint } = await metadata(proof.scope, proof.tripId);
              const deletions = proof.includesItems
                ? await pendingDeletionsWithinTransaction(proof.scope, proof.tripId)
                : [];
              if (searchFingerprint(fingerprint, null, deletions) !== proof.fingerprint ||
                inventories.get(key) !== proof.inventory) valid = false;
            }
          });
          return valid;
        });
      },
      async accepted(scope, tripId, includesItems) {
        const context = await core.captureContext(tripId);
        if (
          context.accountId !== scope.accountId ||
          context.generation !== scope.generation
        )
          throw new Error("SEARCH_ACCOUNT_CHANGED");
        return includesItems ? core.acceptedSnapshot(context) : null;
      },
    },
    account,
  );
}

export function createGuestTripSearchRepository(
  workspace: {
    trips: Pick<GuestLocalWorkspace["trips"], "listTrips" | "getTrip">;
    days: {
      trip(
        tripId: string,
      ): Promise<
        Pick<
          Awaited<ReturnType<GuestLocalWorkspace["days"]["trip"]>>,
          "localManualStatus" | "localManual"
        >
      >;
    };
  },
  owner: () => Promise<string>,
) {
  const root = (
    trip: Pick<
      Awaited<ReturnType<typeof workspace.trips.listTrips>>[number],
      "id" | "name" | "destination" | "startDate" | "endDate"
    >,
  ): SearchTrip => ({
    id: trip.id,
    name: trip.name,
    destination: trip.destination,
    start_date: trip.startDate,
    end_date: trip.endDate,
  });
  return createSearchReader(
    {
      async inventory() {
        return JSON.stringify(
          (await workspace.trips.listTrips())
            .filter((trip) => !trip.deletedAt)
            .sort((a, b) => a.id.localeCompare(b.id))
            .map(root),
        );
      },
      async roots(_scope, after, tripId) {
        return (await workspace.trips.listTrips())
          .filter(
            (trip) =>
              !trip.deletedAt && trip.id > after && (!tripId || trip.id === tripId),
          )
          .sort((a, b) => a.id.localeCompare(b.id))
          .slice(0, 10)
          .map(root);
      },
      async metadata(_scope, tripId) {
        const trip = await workspace.trips.getTrip(tripId);
        const visible = trip && !trip.deletedAt ? root(trip) : null;
        return {
          trip: visible,
          certificate: null,
          revoked: false,
          fingerprint: JSON.stringify(visible),
          mayHaveLocal: !!visible,
        };
      },
      async local(tripId) {
        const result = await workspace.days.trip(tripId);
        if (result.localManualStatus === "UNAVAILABLE")
          throw new Error("SEARCH_LOCAL_UNAVAILABLE");
        return result.localManual;
      },
    },
    owner,
  );
}

function createSearchReader(source: SearchSource, account: () => Promise<string>) {
  async function current(
    scope: AccountScope,
    tripId: string,
    includesItems: boolean,
    readAccepted = true,
  ) {
    const before = await source.metadata(scope, tripId);
    if (!before.trip || before.revoked) return null;
    const snapshot =
      readAccepted
        ? ((await source.accepted?.(scope, tripId, includesItems)) ?? null)
        : null;
    const local =
      includesItems && before.mayHaveLocal
        ? ((await source.local?.(tripId)) ?? null)
        : null;
    const pendingDeletions = includesItems
      ? (await source.pendingDeletions?.(scope, tripId)) ?? []
      : [];
    await assertAccountRequestContext(scope, account);
    const after = await source.metadata(scope, tripId);
    if (
      before.fingerprint !== after.fingerprint ||
      (snapshot &&
        (!after.certificate ||
          Object.entries(after.certificate).some(
            ([key, value]) => Reflect.get(snapshot.certificate, key) !== value,
          )))
    )
      throw new Error("SEARCH_STALE");
    if (
      (snapshot &&
        (snapshot.actor.accountId !== scope.accountId ||
          snapshot.actor.tripId !== tripId)) ||
      (local &&
        (local.scope.accountId !== scope.accountId ||
          local.scope.tripId !== tripId ||
          local.scope.generation !== scope.generation))
    )
      throw new Error("SEARCH_ACTOR_SCOPE");
    const inventory = await source.inventory(scope);
    await assertAccountRequestContext(scope, account);
    return {
      trip: before.trip,
      snapshot,
      local,
      pendingDeletions: new Set(pendingDeletions),
      proof: {
        scope,
        tripId,
        includesItems,
        metadataFingerprint: before.fingerprint,
        fingerprint: searchFingerprint(
          before.fingerprint,
          local?.source.fingerprint ?? null,
          pendingDeletions,
        ),
        inventory,
      },
    };
  }
  async function validate(
    proofs: readonly SearchProof[],
    corpus?: Pick<SearchPage, "scope" | "inventory">,
  ) {
    if (source.validateAccountFence) return source.validateAccountFence(proofs, corpus);
    if (corpus) {
      await assertAccountRequestContext(corpus.scope, account);
      if ((await source.inventory(corpus.scope)) !== corpus.inventory) return false;
    }
    for (const proof of proofs) {
      await assertAccountRequestContext(proof.scope, account);
      const latest = await current(proof.scope, proof.tripId, proof.includesItems, false);
      if (
        !latest ||
        latest.proof.fingerprint !== proof.fingerprint ||
        latest.proof.inventory !== proof.inventory
      )
        return false;
    }
    if (corpus) await assertAccountRequestContext(corpus.scope, account);
    return true;
  }
  return {
    validate,
    async page(
      input: SearchInput,
      cursor: SearchCursor | null = null,
    ): Promise<SearchPage> {
      const scope = cursor?.scope ?? (await captureAccountScope(account));
      await assertAccountRequestContext(scope, account);
      const key = JSON.stringify([input.query, input.tripId, input.category]);
      if (cursor && cursor.key !== key) throw new Error("SEARCH_CURSOR_SCOPE");
      const inventoryKey = await source.inventory(scope);
      if (input.tripId) coreUuid.parse(input.tripId);
      if (!input.query.trim())
        return {
          scope,
          key,
          inventory: inventoryKey,
          results: [],
          proofs: [],
          cursor: null,
        };
      const rows = cursor?.within
        ? await source.roots(scope, "", cursor.within.tripId)
        : await source.roots(scope, cursor?.afterTrip ?? "", input.tripId);
      if (cursor?.within && !rows.length) throw new Error("SEARCH_STALE");
      const results: SearchResult[] = [],
        proofs: SearchProof[] = [];
      let inspected = 0,
        afterTrip = cursor?.afterTrip ?? "",
        within: SearchCursor["within"] = null;
      for (const row of rows) {
        const value = await current(scope, row.id, input.category !== "TRIPS");
        if (!value) {
          afterTrip = row.id;
          continue;
        }
        proofs.push(value.proof);
        if (cursor?.within && cursor.within.fingerprint !== value.proof.fingerprint)
          throw new Error("SEARCH_STALE");
        if (!input.tripId && input.category !== "ITINERARY" && !cursor?.within) {
          const match = matchSearchTrip(value.trip, input.query);
          if (match) results.push(match);
        }
        const snapshot = value.snapshot;
        const localItems = new Map(value.local?.items.map((item) => [item.itemId, item]));
        const events = new Map(
          snapshot?.graph.itinerary_events.map((row) => [String(row.id), row]),
        );
        const ids = [...new Set([...events.keys(), ...localItems.keys()])]
          .filter((id) => !value.pendingDeletions.has(id) &&
            id > (cursor?.within?.afterItem ?? ""))
          .sort((a, b) => a.localeCompare(b));
        for (let index = 0; index < ids.length; index++) {
          const id = ids[index];
          const event = events.get(id);
          const item =
            localItems.get(id) ??
            (snapshot && event
              ? projectCoreItem(snapshot.graph, snapshot.actor, id, {
                  rosterHash: snapshot.certificate.roster_hash,
                  participatingPersonIds: snapshot.participatingPersonIds,
                })
              : null);
          const note = localItems.has(id) ? item?.description : event?.description;
          const match =
            item && searchableItem(item)
              ? matchSearchItem(
                  item,
                  value.trip,
                  input.query,
                  typeof note === "string" ? note : undefined,
                )
              : null;
          if (match) results.push(match);
          inspected++;
          if (inspected >= 100 && index < ids.length - 1) {
            within = {
              tripId: row.id,
              afterItem: id,
              fingerprint: value.proof.fingerprint,
            };
            break;
          }
        }
        if (within) break;
        afterTrip = row.id;
        if (inspected >= 100) break;
      }
      if (!(await validate(proofs, { scope, inventory: inventoryKey })))
        throw new Error("SEARCH_STALE");
      await assertAccountRequestContext(scope, account);
      const hasNext =
        within || (await source.roots(scope, afterTrip, input.tripId)).length > 0;
      await assertAccountRequestContext(scope, account);
      return {
        scope,
        key,
        inventory: inventoryKey,
        results,
        proofs,
        cursor: hasNext ? { scope, key, afterTrip, within } : null,
      };
    },
    async resolve(result: SearchResult, proof: SearchProof) {
      if (result.tripId !== proof.tripId) return null;
      if (result.category === "TRIPS" && result.id !== result.tripId) return null;
      await assertAccountRequestContext(proof.scope, account);
      const value = await current(proof.scope, result.tripId, proof.includesItems);
      if (
        !value ||
        value.proof.fingerprint !== proof.fingerprint ||
        value.proof.inventory !== proof.inventory
      )
        return null;
      if (result.category === "TRIPS")
        return { kind: "TRIP" as const, tripId: value.trip.id };
      if (value.pendingDeletions.has(result.id)) return null;
      const snapshot = value.snapshot;
      const item =
        value.local?.items.find(({ itemId }) => itemId === result.id) ??
        (snapshot
          ? projectCoreItem(snapshot.graph, snapshot.actor, result.id, {
              rosterHash: snapshot.certificate.roster_hash,
              participatingPersonIds: snapshot.participatingPersonIds,
            })
          : null);
      const family = item && searchableItem(item);
      if (!item || !family || !(await validate([value.proof]))) return null;
      return {
        kind: "ITEM_DETAIL_ROUTE" as const,
        family,
        itemId: item.itemId,
        tripId: value.trip.id,
      };
    },
  };
}
function searchableItem(item: SearchItem) {
  if (item.hidden || ["cancelled", "skipped"].includes(String(item.status))) return;
  return itemFamilies.find((family) => family === item.family);
}

export async function readTripSearchRepository() {
  const generation = getAccountGeneration();
  const principal = await readCommittedLocalPrincipal();
  if (generation !== getAccountGeneration() || !principal)
    throw new Error("SEARCH_ACCOUNT_CHANGED");
  if (principal.kind === "GUEST") {
    const { openGuestLocalWorkspace } = await import("../auth/guestLocalWorkspace");
    const workspace = await openGuestLocalWorkspace();
    if (
      workspace.scope.localId !== principal.localId ||
      workspace.scope.generation !== generation
    )
      throw new Error("SEARCH_ACCOUNT_CHANGED");
    const scope = { accountId: principal.localId, generation };
    return createGuestTripSearchRepository(workspace, async () => {
      assertAccountRequestGeneration(scope);
      const guest = await requireCommittedGuestPrincipal();
      assertAccountRequestGeneration(scope);
      if (guest.localId !== principal.localId) throw new Error("SEARCH_ACCOUNT_CHANGED");
      return guest.localId;
    });
  }
  if (principal.kind !== "ACCOUNT") throw new Error("SEARCH_ACCOUNT_CHANGED");
  const database = await readInitializedDatabase();
  await assertAccountRequestContext(
    { accountId: principal.accountId, generation },
    requireActiveUserId,
  );
  const core = createTripCoreV2Repository(
    database,
    requireActiveUserId,
    tripCoreSha256Hex,
  );
  return createTripSearchRepository(database, core, requireActiveUserId);
}
