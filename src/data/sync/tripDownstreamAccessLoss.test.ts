import { coreAccessLossSchema } from "@/domain/trip/tripCoreMemberAccess";
import { createHash, randomUUID } from "node:crypto";
import { emptyCoreGraph } from "@/domain/trip/tripCoreV2Mutation";
import { makeCoreReadCollection } from "@/domain/trip/tripCoreV2Read";
import { expect, it, vi } from "vitest";
import { ApiClientError } from "../api/client";
import type { CoreReadTransport } from "../api/tripCoreV2Transport";
import { getAccountGeneration } from "../auth/accountGeneration";
import type { CoreAcceptedSnapshot } from "../repositories/tripCoreV2Repository";
import { createTripDownstreamCoordinator, refreshCoreDownstream } from "./tripDownstreamCoordinator";
vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));

function fixture(status: number, snapshot: CoreAcceptedSnapshot | null = null, code?: string) {
  const context = {
    accountId: randomUUID(),
    tripId: randomUUID(),
    generation: getAccountGeneration(),
  };
  const error = new ApiClientError("READ_DENIED", "http", status, code);
  const core = {
    acceptedSnapshot: vi.fn(async () => snapshot),
    refresh: vi.fn(async () => {
      throw Error("UNEXPECTED_COLLECTION_APPLY");
    }),
    materializeDeferredExpenseItemRelations: vi.fn(async () => false),
  };
  const transport = {
    collection: vi.fn<CoreReadTransport["collection"]>(async () => {
      throw error;
    }),
  };
  return { context, error, core, transport };
}

it.each([
  [403, "CORE_CONNECTION_BUSY"],
  [404, undefined],
  [503, undefined],
  [503, "CORE_CAPABILITY_CLOSED"],
  [503, "CORE_EXECUTION_UNAVAILABLE"],
] as const)(
  "a denied %s read (%s) uses the formal self observation before notifying cache change",
  async (status, code) => {
    const f = fixture(status, status === 503 ? ({} as CoreAcceptedSnapshot) : null, code);
    const loss = vi.fn(async () => ({
      status: "ACCESS_REVOKED" as const,
      observation: coreAccessLossSchema.parse({
        schemaId: "otr.trip.core-access-loss/1",
        accountId: f.context.accountId,
        tripId: f.context.tripId,
        personId: randomUUID(),
        state: "ACCESS_REVOKED",
        coreReference: { epoch: randomUUID(), revision: 2, accessRevision: 2 },
      }),
    }));
    await expect(
      refreshCoreDownstream(f.core, f.context, f.transport, loss),
    ).resolves.toBe("ACCESS_REVOKED");
    expect(loss).toHaveBeenCalledExactlyOnceWith(f.context);
    expect(f.core.refresh).not.toHaveBeenCalled();
    expect(f.core.materializeDeferredExpenseItemRelations)
      .toHaveBeenCalledExactlyOnceWith(f.context, f.context.tripId);
  },
);

it.each([404, 503])("an unconfirmed %s preserves the original read failure", async (status) => {
  const f = fixture(status, {} as CoreAcceptedSnapshot);
  const loss = vi.fn(async () => ({ status: "ABSENT_UNCONFIRMED" as const }));
  await expect(refreshCoreDownstream(f.core, f.context, f.transport, loss)).rejects.toBe(
    f.error,
  );
  expect(loss).toHaveBeenCalledExactlyOnceWith(f.context);
  expect(f.core.refresh).not.toHaveBeenCalled();
  expect(f.core.materializeDeferredExpenseItemRelations).not.toHaveBeenCalled();
});

it.each([401, 409, 503, 0])(
  "a %s failure never starts the access-loss observation",
  async (status) => {
    const f = fixture(status);
    const loss = vi.fn(async () => ({ status: "ABSENT_UNCONFIRMED" as const }));
    await expect(
      refreshCoreDownstream(f.core, f.context, f.transport, loss),
    ).rejects.toBe(f.error);
    expect(loss).not.toHaveBeenCalled();
  },
);

it("strict adapter scope or transport failure remains an error and never applies an empty snapshot", async () => {
  const f = fixture(403),
    stale = Error("ACCOUNT_REQUEST_CONTEXT_CHANGED");
  const loss = vi.fn(async () => {
    throw stale;
  });
  await expect(refreshCoreDownstream(f.core, f.context, f.transport, loss)).rejects.toBe(
    stale,
  );
  expect(f.core.refresh).not.toHaveBeenCalled();
});

it("legacy callers without the formal observer retain the original rejection", async () => {
  const f = fixture(403);
  await expect(refreshCoreDownstream(f.core, f.context, f.transport)).rejects.toBe(
    f.error,
  );
  expect(f.core.refresh).not.toHaveBeenCalled();
});

it.each(["network", "timeout"] as const)(
  "a %s failure with stale HTTP metadata does not start the observer",
  async (kind) => {
    const f = fixture(403),
      error = new ApiClientError("TRANSPORT_FAILURE", kind, 403);
    f.transport.collection.mockRejectedValue(error);
    const loss = vi.fn(async () => ({ status: "ABSENT_UNCONFIRMED" as const }));
    await expect(
      refreshCoreDownstream(f.core, f.context, f.transport, loss),
    ).rejects.toBe(error);
    expect(loss).not.toHaveBeenCalled();
  },
);

it.each([[false, false], [true, false], [true, true]])(
  "resumes linked expenses from a verified downstream collection (unchanged=%s, deferred changed=%s)",
  async (unchanged, deferredChanged) => {
    const f = fixture(200);
    const epoch = randomUUID();
    const collection = await makeCoreReadCollection([], {
      actorAccountId: f.context.accountId,
      tripId: f.context.tripId,
      epoch,
      revision: 2,
      accessRevision: 1,
      participatingRosterHash: "a".repeat(64),
      actorPersonBindingHash: "b".repeat(64),
      generatedAt: "2026-12-04T00:00:00.000Z",
    }, async (bytes) => createHash("sha256").update(bytes).digest("hex"));
    const snapshot: CoreAcceptedSnapshot = {
      graph: emptyCoreGraph(),
      actor: { ...f.context, personId: null, personIds: [], active: true, canManageShared: false },
      participatingPersonIds: [],
      certificate: {
        epoch,
        revision: "2",
        access_revision: 1,
        applied_generation: f.context.generation,
        roster_hash: collection.manifest.participatingRosterHash,
        actor_person_binding_hash: collection.manifest.actorPersonBindingHash,
        manifest_sha256: collection.manifest.manifestSha256,
        ordinary_order_version: 0,
      },
    };
    f.core.acceptedSnapshot.mockResolvedValue(snapshot);
    if (!unchanged) f.core.acceptedSnapshot.mockResolvedValueOnce(null);
    f.core.refresh.mockResolvedValue(undefined as never);
    f.core.materializeDeferredExpenseItemRelations.mockResolvedValue(deferredChanged);
    const transport = { collection: async () => collection };
    await expect(refreshCoreDownstream(f.core, f.context, transport))
      .resolves.toBe(!unchanged || deferredChanged);
    expect(f.core.materializeDeferredExpenseItemRelations)
      .toHaveBeenCalledExactlyOnceWith(f.context, f.context.tripId);
    expect(f.core.acceptedSnapshot.mock.invocationCallOrder.at(-1))
      .toBeLessThan(f.core.materializeDeferredExpenseItemRelations.mock.invocationCallOrder[0]);
    expect(f.core.refresh).toHaveBeenCalledTimes(unchanged ? 0 : 1);
  },
);

it("uses the existing backoff for an explicitly busy collection without a second lease request", async () => {
  const f = fixture(503, {} as CoreAcceptedSnapshot, "CORE_CONNECTION_BUSY");
  const loss = vi.fn(async () => ({ status: "ABSENT_UNCONFIRMED" as const }));
  const collection = await makeCoreReadCollection([], {
    actorAccountId: f.context.accountId,
    tripId: f.context.tripId,
    epoch: randomUUID(),
    revision: 2,
    accessRevision: 1,
    participatingRosterHash: "a".repeat(64),
    actorPersonBindingHash: "b".repeat(64),
    generatedAt: "2026-12-04T00:00:00.000Z",
  }, async (bytes) => createHash("sha256").update(bytes).digest("hex"));
  let now = 0;
  const notify = vi.fn();
  const reads = createTripDownstreamCoordinator({
    account: async () => f.context.accountId,
    scope: async () => f.context,
    discover: async () => [f.context.tripId],
    pull: async () => (await refreshCoreDownstream(f.core, f.context, f.transport, loss)) === true,
    now: () => now,
    random: () => 0.5,
    notify,
  });

  await expect(reads.trip(f.context.tripId)).rejects.toBe(f.error);
  now = 14_999;
  await reads.trip(f.context.tripId);
  expect(f.transport.collection).toHaveBeenCalledOnce();
  expect(loss).not.toHaveBeenCalled();
  expect(f.core.refresh).not.toHaveBeenCalled();
  expect(f.core.materializeDeferredExpenseItemRelations).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();

  f.transport.collection.mockResolvedValueOnce(collection);
  f.core.refresh.mockResolvedValueOnce(undefined as never);
  now = 15_000;
  await reads.trip(f.context.tripId);
  expect(f.transport.collection).toHaveBeenCalledTimes(2);
  expect(f.core.refresh).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledOnce();
  expect(loss).not.toHaveBeenCalled();
});
