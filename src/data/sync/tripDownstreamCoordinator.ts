import { ApiClientError } from "../api/client";
import { readRetryDeadline } from "./readBackoff";
import type { createMemberAccessLossAdapter } from "../api/memberAccessLossAdapter";
import { coreUuid, coreRevision } from "@/domain/trip/tripCoreV2";
import { authorizedTripVersionFromCollection } from "@/domain/trip/tripAuthorizedVersion";
import type { ImportHash } from "@/domain/trip/flightImportReview";
import { AppState } from "react-native";
import {
  assertAccountRequestContext,
  assertAccountRequestGeneration,
  type AccountScope,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import type { createTripCoreV2Repository } from "../repositories/tripCoreV2Repository";
import type { CoreReadTransport } from "../api/tripCoreV2Transport";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "../auth/accountGeneration";

// A validated unchanged collection only needs reinstallation for an unreconciled expense receipt.
export async function refreshCoreDownstream(
  core: Pick<
    ReturnType<typeof createTripCoreV2Repository>,
    "acceptedSnapshot" | "refresh"
  > & Partial<Pick<ReturnType<typeof createTripCoreV2Repository>,
    "canReconcileExpenseReceipt" | "materializeDeferredExpenseItemRelations">>,
  context: AccountRequestContext,
  transport: CoreReadTransport,
  readAccessLoss?: ReturnType<typeof createMemberAccessLossAdapter>,
) {
  const before = await core.acceptedSnapshot(context).catch((error: unknown) => {
    // An interrupted install can advance the scope watermark before replacing the certificate.
    if (error instanceof Error && error.message === "CORE_READ_ACCESS_MISMATCH") return null;
    throw error;
  });
  let result;
  try {
    result = await transport.collection(context);
  } catch (error) {
    if (
      readAccessLoss &&
      error instanceof ApiClientError &&
      error.kind === "http" &&
      // An ambiguous 503 can hide revocation. An explicit busy queue has no access result.
      (error.status === 403 || error.status === 404 ||
        (before && error.status === 503 && error.code !== "CORE_CONNECTION_BUSY"))
    ) {
      const loss = await readAccessLoss(context);
      if (loss.status === "ACCESS_REVOKED") {
        await core.materializeDeferredExpenseItemRelations?.(context, context.tripId)
          .catch(() => undefined);
        return "ACCESS_REVOKED" as const;
      }
    }
    throw error;
  }
  const m = result.manifest,
    c = before?.certificate;
  const unchanged =
    before && c &&
    c.epoch === m.epoch &&
    coreRevision.parse(JSON.parse(c.revision)) === m.revision &&
    c.access_revision === m.accessRevision &&
    c.roster_hash === m.participatingRosterHash &&
    c.actor_person_binding_hash === m.actorPersonBindingHash &&
    c.ordinary_order_version === (m.ordinaryOrderVersion ?? 0) &&
    (c.flight_journey_version ?? 0) === (m.flightJourneyVersion ?? 0) &&
    !(await core.canReconcileExpenseReceipt?.(context, before.graph));
  if (!unchanged) {
    await core.refresh(context, { collection: async () => result });
    if (!(await core.acceptedSnapshot(context)))
      throw Error("CORE_DOWNSTREAM_CERTIFICATE_MISSING");
  }
  // A verified collection can arrive after the original Ledger CREATE has completed.
  const deferredChanged = await core.materializeDeferredExpenseItemRelations?.(context, context.tripId)
    .catch(() => false);
  return !unchanged || deferredChanged === true;
}

export type TripDiscoveryReadObservation = Readonly<{
  scope: AccountScope;
  status: "RESTORING" | "CONFIRMED" | "UNAVAILABLE";
  hasConfirmedSnapshot: boolean;
}>;
export async function refreshCoreDownstreamVersioned(
  core: Parameters<typeof refreshCoreDownstream>[0],
  context: AccountRequestContext,
  transport: CoreReadTransport,
  hash: ImportHash,
) {
  const observed: { collection?: Awaited<ReturnType<CoreReadTransport["collection"]>> } =
    {};
  const changed = await refreshCoreDownstream(core, context, {
    collection: async (...args) => {
      observed.collection = await transport.collection(...args);
      return observed.collection;
    },
  });
  if (!observed.collection) throw Error("CORE_DOWNSTREAM_COLLECTION_MISSING");
  const result = await authorizedTripVersionFromCollection(
    observed.collection,
    context.accountId,
    context.tripId,
    hash,
  );
  assertAccountRequestGeneration(context);
  return { changed: changed === true, version: result.token };
}

type Dependencies = {
  scope(): Promise<AccountScope | null>;
  account(): Promise<string>;
  discover(scope: AccountScope): Promise<string[]>;
  accessLoss?: {
    retainedTripIds(scope: AccountScope): Promise<string[]>;
    observe(context: AccountRequestContext): Promise<boolean>;
  };
  version?(scope: AccountScope, tripId: string): Promise<string>;
  pullAfterClaim?(context: AccountRequestContext): Promise<number>;
  pull(
    scope: AccountScope,
    tripId: string,
  ): Promise<boolean | { changed: boolean; version?: string; accessRevoked?: true }>;
  notify(scope: AccountScope, tripIds: string[], discoveryChanged: boolean, accessRevoked?: true): void;
  observeDiscovery?(observation: TripDiscoveryReadObservation): void;
  now?: () => number;
  random?: () => number;
};
type ReadState = {
  next: number;
  failures: number;
  running?: Promise<void>;
  observation?: TripDiscoveryReadObservation;
  version?: string;
};

// Ephemeral read coalescing only. Certificates and Pending/UNKNOWN remain owned by Core.
export function createTripDownstreamCoordinator(deps: Dependencies) {
  const reads = new Map<string, ReadState>();
  let versionGeneration = 0;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  let tail = Promise.resolve();
  const readKey = (scope: AccountScope, id: string) => `${scope.generation}:${scope.accountId}:${id}`;
  const serial = (work: () => Promise<void>) => {
    const run = tail.then(work);
    tail = run.catch(() => undefined);
    return run;
  };
  async function run(
    scope: AccountScope,
    id: string,
    work: (state: ReadState) => Promise<void>,
    invalidated: boolean | "after-in-flight" = false,
    isCurrent?: () => boolean,
  ) {
    await assertAccountRequestContext(scope, deps.account);
    const key = readKey(scope, id);
    for (const [prior, state] of reads)
      if (!prior.startsWith(`${scope.generation}:${scope.accountId}:`) && !state.running)
        reads.delete(prior);
    let state = reads.get(key);
    while (state?.running && invalidated === "after-in-flight") {
      await state.running;
      await assertAccountRequestContext(scope, deps.account);
      state = reads.get(key);
    }
    if (state?.running) return state.running;
    if (state && now() < state.next && (!invalidated || state.failures > 0)) return;
    state ??= { next: 0, failures: 0 };
    reads.set(key, state);
    const current = state;
    let skipped = false;
    const observe = (status: TripDiscoveryReadObservation["status"]) => {
      if (id !== "discovery") return;
      current.observation = {
        scope: { ...scope },
        status,
        hasConfirmedSnapshot: status === "CONFIRMED" ||
          current.observation?.hasConfirmedSnapshot === true,
      };
      try {
        deps.observeDiscovery?.(current.observation);
      } catch {
        /* A view cannot invalidate the read checkpoint. */
      }
    };
    current.running = serial(async () => {
      const live = await deps.scope();
      if (
        !live ||
        live.accountId !== scope.accountId ||
        live.generation !== scope.generation
      )
        throw Error("TRIP_DOWNSTREAM_NOT_CURRENT");
      await assertAccountRequestContext(scope, deps.account);
      if (isCurrent && !isCurrent()) {
        skipped = true;
        return;
      }
      observe("RESTORING");
      await work(current);
      await assertAccountRequestContext(scope, deps.account);
    })
      .then(
        () => {
          if (skipped) return;
          current.failures = 0;
          current.next = now() + 15_000;
          observe("CONFIRMED");
        },
        (error: unknown) => {
          current.next = readRetryDeadline(current.failures++, error, now(), random());
          observe("UNAVAILABLE");
          throw error;
        },
      )
      .finally(() => {
        delete current.running;
      });
    return current.running;
  }
  async function trip(
    scope: AccountScope,
    tripId: string,
    invalidated = false,
    isCurrent?: () => boolean,
  ) {
    coreUuid.parse(tripId);
    return run(
      scope,
      tripId,
      async (state) => {
        const capturedVersionGeneration = versionGeneration;
        const version = await deps.version?.(scope, tripId);
        await assertAccountRequestContext(scope, deps.account);
        if (capturedVersionGeneration !== versionGeneration || (isCurrent && !isCurrent())) return;
        if (version !== undefined && version === state.version) return;
        const result = await deps.pull(scope, tripId);
        await assertAccountRequestContext(scope, deps.account);
        // Only the actual validated/applied collection can establish a cache token.
        state.version =
          typeof result === "boolean" || capturedVersionGeneration !== versionGeneration
            ? undefined
            : result.version;
        const changed = typeof result === "boolean" ? result : result.changed;
        if (typeof result !== "boolean" && result.accessRevoked)
          deps.notify(scope, [tripId], true, true);
        else if (changed) deps.notify(scope, [tripId], false);
      },
      invalidated,
      isCurrent,
    );
  }
  async function discover(scope: AccountScope, isCurrent?: () => boolean) {
    let ids: string[] | undefined;
    await run(
      scope,
      "discovery",
      async () => {
        ids = await deps.discover(scope);
        await assertAccountRequestContext(scope, deps.account);
        deps.notify(scope, [], true);
      },
      false,
      isCurrent,
    );
    return ids;
  }
  async function reconcileMissing(scope: AccountScope, ids: string[], isCurrent?: () => boolean) {
    const accessLoss = deps.accessLoss;
    if (!accessLoss || (isCurrent && !isCurrent())) return;
    try {
      const retained = await accessLoss.retainedTripIds(scope);
      await assertAccountRequestContext(scope, deps.account);
      const listed = new Set(ids);
      let next: { tripId: string; due: number } | undefined;
      // One eligible observation per successful Discovery. Earliest due first so a
      // Trip that keeps returning no proof cannot starve other retained Trips.
      const nowAtScan = now();
      for (const tripId of retained) {
        if (listed.has(tripId)) continue;
        const state = reads.get(readKey(scope, `access-loss:${tripId}`));
        const due = state?.next ?? 0;
        if (!state?.running && due <= nowAtScan && (!next || due < next.due))
          next = { tripId, due };
      }
      if (!next) return;
      const { tripId } = next;
      await run(scope, `access-loss:${tripId}`, async () => {
        const revoked = await accessLoss.observe({ ...scope, tripId });
        await assertAccountRequestContext(scope, deps.account);
        if (revoked) deps.notify(scope, [tripId], true, true);
      }, false, isCurrent);
    } catch {
      // No proof means the cache survives; ordinary Discovery has already completed.
      await assertAccountRequestContext(scope, deps.account);
    }
  }
  async function readAfterClaim(context: AccountRequestContext) {
    let discoveryConfirmed = false;
    let refreshGeneration: number | undefined;
    try {
      await assertAccountRequestContext(context, deps.account);
      if (!deps.pullAfterClaim) return { status: "UNKNOWN" as const, context };
      // In-flight ordinary discovery may have started before the Claim committed.
      await run(
        context,
        "discovery",
        async () => {
          await deps.discover(context);
          await assertAccountRequestContext(context, deps.account);
          deps.notify(context, [], true);
          discoveryConfirmed = true;
        },
        "after-in-flight",
      );
      if (!discoveryConfirmed) return { status: "SKIPPED" as const, context };
      await run(
        context,
        context.tripId,
        async (state) => {
          // Claim readback needs a real collection even when the cached version matches.
          const applied = await deps.pullAfterClaim!(context);
          await assertAccountRequestContext(context, deps.account);
          if (!Number.isSafeInteger(applied) || applied < 1)
            throw Error("CLAIM_REFRESH_UNPROVEN");
          state.version = undefined;
          deps.notify(context, [context.tripId], false);
          refreshGeneration = applied;
        },
        "after-in-flight",
      );
      await assertAccountRequestContext(context, deps.account);
      return refreshGeneration === undefined
        ? { status: "SKIPPED" as const, context }
        : { status: "EXECUTED" as const, context, refreshGeneration };
    } catch (error) {
      return {
        status:
          error instanceof ApiClientError && error.kind === "http"
            ? ("FAILED" as const)
            : ("UNKNOWN" as const),
        context,
      };
    }
  }
  return {
    readAfterClaim,
    discoveryObservation(scope: AccountScope) {
      if (scope.generation !== getAccountGeneration()) return null;
      return (
        reads.get(`${scope.generation}:${scope.accountId}:discovery`)?.observation ?? null
      );
    },
    clearVersions() {
      versionGeneration += 1;
      for (const state of reads.values()) delete state.version;
    },
    async discovery(
      focused?: AccountRequestContext,
      isFocused?: () => boolean,
      isActive?: () => boolean,
    ) {
      const scope = await deps.scope();
      if (!scope || (isActive && !isActive())) return;
      const ids = await discover(scope, isActive);
      const canReadFocused = () => (!isActive || isActive()) && (!isFocused || isFocused());
      let focusedFailed = false;
      try {
        if (focused?.accountId === scope.accountId && focused.generation === scope.generation &&
            canReadFocused()) {
          await trip(scope, focused.tripId, false, canReadFocused);
        }
      } catch (error) {
        focusedFailed = true;
        throw error;
      } finally {
        // A successful catalog can qualify access-loss checks for other Trips.
        if (ids && scope.generation === getAccountGeneration()) {
          const reconcile = reconcileMissing(scope, ids, isActive);
          if (focusedFailed) await reconcile.catch(() => undefined);
          else await reconcile;
        }
      }
    },
    async focusedTrip(context: AccountRequestContext, isCurrent: () => boolean) {
      if (!isCurrent()) return;
      const scope = await deps.scope();
      if (
        scope?.accountId !== context.accountId ||
        scope.generation !== context.generation ||
        !isCurrent()
      ) return;
      // The active Trip has its own cadence. Joining an in-flight read and failure
      // backoff still use the same serial lane as ordinary discovery and entry.
      await trip(scope, context.tripId, true, isCurrent);
    },
    async invalidate(context: AccountRequestContext) {
      await assertAccountRequestContext(context, deps.account);
      const running = reads.get(
        `${context.generation}:${context.accountId}:${context.tripId}`,
      )?.running;
      if (running) await running.catch(() => undefined);
      await assertAccountRequestContext(context, deps.account);
      const live = await deps.scope();
      if (live?.accountId !== context.accountId || live.generation !== context.generation)
        return;
      await trip(context, context.tripId, true);
    },
    async trip(tripId: string, expected?: AccountScope, isCurrent?: () => boolean) {
      const scope = await deps.scope();
      if (expected) {
        await assertAccountRequestContext(expected, deps.account);
        if (
          scope?.accountId !== expected.accountId ||
          scope.generation !== expected.generation
        )
          return;
      }
      if (scope) await trip(scope, tripId, false, isCurrent);
    },
    async account() {
      const scope = await deps.scope();
      if (!scope) return;
      // Do not hold the serial read lane while enqueueing its individual Trip reads.
      const ids = await discover(scope);
      if (!ids) return;
      for (const id of ids) {
        try {
          await trip(scope, id);
        } catch {
          await assertAccountRequestContext(scope, deps.account);
        }
      }
      await reconcileMissing(scope, ids);
    },
  };
}

let coordinator: ReturnType<typeof createTripDownstreamCoordinator> | undefined;
let foregroundTrip: AccountRequestContext | null = null;
subscribeAccountGeneration(() => {
  foregroundTrip = null;
  coordinator?.clearVersions();
});

export function observeForegroundTrip(context: AccountRequestContext) {
  if (context.generation !== getAccountGeneration()) return () => {};
  const lease = Object.freeze({ ...context });
  foregroundTrip = lease;
  coordinator?.clearVersions();
  return () => {
    if (foregroundTrip !== lease) return;
    foregroundTrip = null;
    coordinator?.clearVersions();
  };
}
const discoveryObservationListeners = new Set<
  (value: TripDiscoveryReadObservation) => void
>();
export function subscribeTripDiscoveryReadObservation(
  listener: (value: TripDiscoveryReadObservation) => void,
) {
  discoveryObservationListeners.add(listener);
  return () => {
    discoveryObservationListeners.delete(listener);
  };
}
export function readTripDiscoveryReadObservation(scope: AccountScope) {
  return coordinator?.discoveryObservation(scope) ?? null;
}
async function nativeCoordinator() {
  if (coordinator) return coordinator;
  const [
    { requireAdoptedUserId, readCommittedLocalPrincipal, readCommittedLocalSession },
    { isGeneralAccountCloudSyncEnabled },
    Network,
    { notifyLedgerReadCompletion },
  ] = await Promise.all([
    import("../auth/authRepository"),
    import("./nativeTripQaScope"),
    import("expo-network"),
    import("./ledgerOperationalSync"),
  ]);
  async function readCoreCache() {
    const [
      { readInitializedDatabase },
      { createTripCoreV2Repository },
      { tripCoreSha256Hex },
    ] = await Promise.all([
      import("../db/database"),
      import("../repositories/tripCoreV2Repository"),
      import("../repositories/tripCoreSha256"),
    ]);
    return createTripCoreV2Repository(await readInitializedDatabase(), requireAdoptedUserId, tripCoreSha256Hex);
  }

  coordinator ??= createTripDownstreamCoordinator({
    account: requireAdoptedUserId,
    async scope() {
      if (!isGeneralAccountCloudSyncEnabled() || AppState.currentState !== "active")
        return null;
      const generation = getAccountGeneration();
      let principal, session;
      try {
        principal = await readCommittedLocalPrincipal();
        session = await readCommittedLocalSession();
      } catch {
        return null;
      }
      if (
        generation !== getAccountGeneration() ||
        principal?.kind !== "ACCOUNT" ||
        principal.accountId !== session?.identity?.userId
      )
        return null;
      const { captureAccountScope } = await import("../auth/accountRequestContext");
      const scope = await captureAccountScope(requireAdoptedUserId);
      if (scope.accountId !== principal.accountId) return null;
      const network = await Network.getNetworkStateAsync();
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      return network.isConnected === false || network.isInternetReachable === false
        ? null
        : scope;
    },
    async discover(scope) {
      const [
        { createTripDiscoveryTransport, refreshTripDiscovery },
        { createTripDiscoveryRepository },
        { readInitializedDatabase },
      ] = await Promise.all([
        import("./tripDiscoveryTransport"),
        import("../repositories/tripDiscoveryRepository"),
        import("../db/database"),
      ]);
      const cache = createTripDiscoveryRepository(
        await readInitializedDatabase(),
        requireAdoptedUserId,
      );
      await refreshTripDiscovery(
        requireAdoptedUserId,
        createTripDiscoveryTransport(requireAdoptedUserId),
        cache,
      );
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      return (await cache.readMerged()).trips
        .filter((row) => row.remoteListed)
        .map((row) => row.id);
    },
    accessLoss: {
      async retainedTripIds(scope) {
        const { scope: retained, tripIds } = await (await readCoreCache()).acceptedTripIds();
        await assertAccountRequestContext(scope, requireAdoptedUserId);
        if (retained.generation !== scope.generation || retained.accountId !== scope.accountId)
          throw Error("TRIP_DOWNSTREAM_NOT_CURRENT");
        return tripIds;
      },
      async observe(context) {
        const [core, { createMemberAccessLossAdapter }] = await Promise.all([
          readCoreCache(),
          import("../api/memberAccessLossAdapter"),
        ]);
        const result = await createMemberAccessLossAdapter(requireAdoptedUserId, core, {
          timeoutMs: 20_000,
        })(context);
        return result.status === "ACCESS_REVOKED";
      },
    },
    async pullAfterClaim(context) {
      const [
        core,
        { createCoreV2Transport },
        { tripCoreSha256Hex },
      ] = await Promise.all([
        readCoreCache(),
        import("../api/tripCoreV2Transport"),
        import("../repositories/tripCoreSha256"),
      ]);
      await assertAccountRequestContext(context, requireAdoptedUserId);
      const collection = await createCoreV2Transport(
        requireAdoptedUserId,
        tripCoreSha256Hex,
        {
          timeoutMs: 20_000,
        },
      ).collection(context);
      await assertAccountRequestContext(context, requireAdoptedUserId);
      const refresh = await core.beginRefresh(
        context,
        collection.manifest.accessRevision,
      );
      await core.install(refresh, collection.manifest, collection.pages);
      await assertAccountRequestContext(context, requireAdoptedUserId);
      return refresh.refreshGeneration;
    },
    async pull(scope, tripId) {
      const [
        core,
        { createCoreV2Transport },
        { tripCoreSha256Hex },
        { createMemberAccessLossAdapter },
      ] = await Promise.all([
        readCoreCache(),
        import("../api/tripCoreV2Transport"),
        import("../repositories/tripCoreSha256"),
        import("../api/memberAccessLossAdapter"),
      ]);
      const context = { ...scope, tripId };
      const result = await refreshCoreDownstream(
        core,
        context,
        createCoreV2Transport(requireAdoptedUserId, tripCoreSha256Hex, {
          timeoutMs: 20_000,
        }),
        createMemberAccessLossAdapter(requireAdoptedUserId, core, {
          timeoutMs: 20_000,
        }),
      );
      if (result === "ACCESS_REVOKED") return { changed: true, accessRevoked: true };
      const roleChanged = await (async () => {
        const [{ readInitializedDatabase }, { refreshTripActorRole }] = await Promise.all([
          import("../db/database"),
          import("../repositories/tripActorRoleRepository"),
        ]);
        return refreshTripActorRole(await readInitializedDatabase(), core, context, requireAdoptedUserId);
      })().catch(() => false);
      return result || roleChanged;
    },
    observeDiscovery(observation) {
      if (observation.scope.generation !== getAccountGeneration()) return;
      for (const listener of discoveryObservationListeners) {
        try {
          listener(observation);
        } catch {
          /* Preserve successful cache apply. */
        }
      }
    },
    notify(scope, journeyIds, discoveryChanged, accessRevoked) {
      notifyLedgerReadCompletion({ ...scope, journeyIds, discoveryChanged, accessRevoked });
    },
  });
  return coordinator;
}

export async function refreshAccountTripReads() {
  await (await nativeCoordinator()).account();
}
export async function refreshFocusedTripReads(isActive: () => boolean) {
  const target = foregroundTrip;
  if (!target || !isActive()) return;
  const read = await nativeCoordinator();
  await read.focusedTrip(target, () => isActive() && foregroundTrip === target);
}
export async function refreshForegroundTripReads(isActive: () => boolean) {
  const target = foregroundTrip;
  const read = await nativeCoordinator();
  await read.discovery(target ?? undefined, () => isActive() && foregroundTrip === target, isActive);
}
export async function refreshTripFromCloud(tripId: string, expected?: AccountScope) {
  await (await nativeCoordinator()).trip(tripId, expected);
}

// Unmounted until the owning private-subscription contract is qualified.
export async function invalidateTripFromCloud(context: AccountRequestContext) {
  await (await nativeCoordinator()).invalidate(context);
}

// Used only after a formal Claim result; authority remains with the existing readers.
export async function refreshDirectedClaimPeople(context: AccountRequestContext) {
  const result = await (await nativeCoordinator()).readAfterClaim(context);
  if (result.status !== "EXECUTED") return result;
  const [
    { requireAdoptedUserId },
    { readInitializedDatabase },
    { createTripCoreV2Repository },
    { tripCoreSha256Hex },
  ] = await Promise.all([
    import("../auth/authRepository"),
    import("../db/database"),
    import("../repositories/tripCoreV2Repository"),
    import("../repositories/tripCoreSha256"),
  ]);
  await assertAccountRequestContext(context, requireAdoptedUserId);
  const core = createTripCoreV2Repository(
    await readInitializedDatabase(),
    requireAdoptedUserId,
    tripCoreSha256Hex,
  );
  const accepted = await core.readAcceptedPeopleConnections(context);
  await assertAccountRequestContext(context, requireAdoptedUserId);
  if (!accepted || accepted.certificate.applied_generation !== result.refreshGeneration)
    return { status: "UNKNOWN" as const, context };
  return {
    status: "EXECUTED" as const,
    context,
    refreshGeneration: result.refreshGeneration,
    accepted,
  };
}
