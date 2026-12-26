import * as queueModule from "./syncOperationRepository";
import { randomUUID, createHash } from "node:crypto";
import { it, expect, vi } from "vitest";
import {
  createCoreV2SyncCoordinator,
  createCoreV2SyncWorker,
  createReviewedSourceOperationSync,
} from "./tripCoreV2SyncWorker";
import { coreClosedCapabilities, validateCoreCommand } from "../../domain/trip/tripCoreV2Commands";
import { coreDefaults } from "../../domain/trip/tripCoreV2";
import { emptyCoreGraph } from "../../domain/trip/tripCoreV2Mutation";
import type { CoreAcceptedSnapshot, createTripCoreV2Repository } from "../repositories/tripCoreV2Repository";
import type { CoreSyncTransport } from "./tripCoreV2SyncWorker";
import type { SyncOperation } from "./syncOperationRepository";
import { canonicalCoreJson, type Json } from "../../domain/trip/tripCoreV2Json";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
const actor = randomUUID(),
  trip = randomUUID(),
  id = randomUUID(),
  op = randomUUID();
const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
async function fixture(scenario?: "MANUAL" | "IMPORT" | "PARTICIPATION" | "LINK_EXPENSE" | "UNLINK_EXPENSE" | "LEGACY_LINK") {
  const documentAdmission = scenario === "MANUAL" || scenario === "IMPORT" ? scenario : undefined;
  const participation = scenario === "PARTICIPATION";
  const expenseRelation = scenario === "LINK_EXPENSE" || scenario === "UNLINK_EXPENSE" || scenario === "LEGACY_LINK";
  const itemId = randomUUID();
  const kind = expenseRelation ? "EXPENSE_LINK" : documentAdmission ? "DOCUMENT" : "ITEM";
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId: op,
    tripId: trip,
    command: expenseRelation ? (scenario === "UNLINK_EXPENSE" ? "UNLINK_EXPENSE" : "LINK_EXPENSE") : participation
      ? "SET_ITEM_PARTICIPATION"
      : documentAdmission ? "CREATE_DOCUMENT_METADATA" : "CREATE_SPARSE_FLIGHT",
    target: { kind, id },
    baseVector: [
      { kind, id, revision: participation ? 5 : scenario === "UNLINK_EXPENSE" ? 1 : null },
      ...(expenseRelation ? [{ kind: "ITEM", id: itemId, revision: 5 }] : []),
    ],
    admission: { mode: documentAdmission ?? "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: expenseRelation ? {
      expenseId: randomUUID(),
      targetKind: "ITEM",
      targetId: itemId,
      ...(scenario === "LEGACY_LINK" ? {} : { expectedExpenseRevision: 2 }),
    } : participation ? { participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null } } : documentAdmission ? {
      title: "test.png",
      media_type: "image/png",
      byte_size: 100,
      sha256: "a".repeat(64),
    } : {
      flightNumberLiteral: "NZ5069",
      departureDate: "2026-12-14",
      ...coreDefaults("member"),
    },
  };
  const ctx = await captureAccountRequestContext(trip, async () => actor),
    applyReceipt = vi.fn();
  const repo = {
    captureContext: async () => ctx,
    pending: async () => [{ command }],
    readGraph: async () => ({ itinerary_events: participation ? [{ id, experience_family: "P1" }] : [] }),
    applyReceipt,
    recordCoreDispatch: vi.fn(),
  } as unknown as ReturnType<typeof createTripCoreV2Repository>;
  const transport = {
    capabilities: vi.fn(async () => coreClosedCapabilities),
    receipt: vi.fn(async () => null),
    submit: vi.fn(),
  } as unknown as CoreSyncTransport;
  const operation = {
    id: op,
    tripId: trip,
    entityType: "TRIP_CORE_V2",
    entityId: id,
    operationType: "CORE_V2_COMMAND",
    idempotencyKey: op,
    payloadJson: canonicalCoreJson(command as unknown as Json),
    ownerUserId: actor,
  } as SyncOperation;
  return {
    worker: createCoreV2SyncWorker(repo, transport, async () => actor, hash),
    repo,
    transport,
    operation,
    applyReceipt,
  };
}
it("does not dispatch a durable command when negotiation remains CLOSED", async () => {
  const f = await fixture();
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  expect(f.transport.submit).not.toHaveBeenCalled();
  expect(f.applyReceipt).not.toHaveBeenCalled();
});
it("looks up lost-response receipt before new capability admission and never redispatches", async () => {
  const f = await fixture(),
    receipt = { operationId: op };
  vi.mocked(f.transport.receipt).mockResolvedValue({
    projection: "FULL",
    domainReceiptId: randomUUID(),
    receipt,
  } as never);
  await f.worker.push(f.operation);
  expect(f.transport.capabilities).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();
  expect(f.applyReceipt).toHaveBeenCalledWith(
    expect.objectContaining({ accountId: actor, tripId: trip }),
    receipt,
  );
});
it("withholds redacted replay without fabricating accepted local facts", async () => {
  const f = await fixture();
  vi.mocked(f.transport.receipt).mockResolvedValue({
    projection: "STATUS_ONLY",
    domainReceiptId: randomUUID(),
    receiptSha256: "a".repeat(64),
    operationId: op,
    outcome: "APPLIED",
    targetRevision: null,
  });
  await expect(f.worker.push(f.operation)).rejects.toThrow(
    "CORE_CURRENT_AUTHORIZATION_REQUIRED",
  );
  expect(f.applyReceipt).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();
});
it("rejects queue identity/intent mismatch before touching the network", async () => {
  const f = await fixture();
  await expect(f.worker.push({ ...f.operation, id: randomUUID() })).rejects.toThrow(
    "CORE_QUEUE_BINDING_MISMATCH",
  );
  expect(f.transport.receipt).not.toHaveBeenCalled();
});
it("rejects another account's operation and old Capture operation types", async () => {
  const f = await fixture();
  await expect(
    f.worker.push({ ...f.operation, ownerUserId: randomUUID() }),
  ).rejects.toThrow("CORE_ACCOUNT_CHANGED");
  await expect(
    f.worker.push({ ...f.operation, operationType: "C_EXECUTE_EVENT_SLOT" }),
  ).rejects.toThrow("CORE_UNSUPPORTED_QUEUE_OPERATION");
  expect(f.transport.receipt).not.toHaveBeenCalled();
});

it("exact Core target wakes and executes only that operation, retaining other same-Trip commands", async () => {
  const f = await fixture(),
    other = { ...f.operation, id: randomUUID() };
  const context = await f.repo.captureContext(trip);
  const resume = vi.fn();
  f.repo.resume = resume;
  const queue = {
    listPending: vi.fn().mockResolvedValue([f.operation, other]),
    markProcessing: vi.fn(),
    markCompleted: vi.fn(),
  };
  const push = vi.fn();
  await createCoreV2SyncCoordinator(
    queue as never,
    { push },
    f.repo,
    trip,
    f.operation.id,
  ).run("AUTHENTICATED_ONLINE");
  expect(resume).toHaveBeenCalledExactlyOnceWith(context, f.operation.id);
  expect(push).toHaveBeenCalledExactlyOnceWith(f.operation);
  expect(queue.markCompleted).toHaveBeenCalledExactlyOnceWith(f.operation.id);
});

async function sourceFixture(family: "P1" | "P2" | "P3" | "P4" | "P5" | "P6" = "P1") {
  const f = await fixture(),
    { universalP1SourceFixture } =
      await import("../../../backend/src/__fixtures__/universalP1Source"),
    source = await universalP1SourceFixture(
      actor,
      trip,
      "2026-11-03",
      family === "P3" || family === "P4" || family === "P5" || family === "P6"
        ? family
        : "P1",
    ),
    proposal = await (family === "P4" || family === "P5" || family === "P6"
      ? (Object.assign(source.input.selection, {
          sourceReview: {
            version:
              family === "P6"
                ? "otr.universal.p6-source-review/1"
                : family === "P5"
                  ? "otr.universal.p5-source-review/1"
                  : "otr.universal.p4-source-review/1",
            decision: "NEW",
            sourceRevision: 1,
            title:
              family === "P6"
                ? "Harbour QA Gallery Visit"
                : family === "P5"
                  ? "Coastal QA Train"
                  : "海滨租车",
            localDate: "2026-11-03",
            ...(family === "P4" ? { endLocalDate: "2026-11-05" } : {}),
            originalReviewed: true,
            tripReviewed: true,
          },
        }),
        source.run())
      : source.run()),
    slot = proposal.body.plan.slots[0];
  const command = {
    contractVersion: 2 as const,
    intentVersion: 2 as const,
    operationId: op,
    tripId: trip,
    command:
      family === "P2" ? ("CREATE_SPARSE_FLIGHT" as const) : ("CREATE_ITEM" as const),
    target: { kind: "ITEM" as const, id },
    baseVector: [{ kind: "ITEM" as const, id, revision: null }],
    admission: {
      mode: "REVIEWED_SOURCE" as const,
      sourceIntentId: slot.slotId,
      policyVersion: null,
    },
    payload:
      family === "P2"
        ? {
            flightNumberLiteral: "NZ501",
            departureDate: "2026-11-02",
            ...coreDefaults("member"),
          }
        : slot.payload,
  };
  f.repo.pending = vi.fn(async () => [{ command }] as never);
  const operation = { ...f.operation, payloadJson: canonicalCoreJson(command as Json) },
    domainReceiptId = randomUUID(),
    receipt = {
      operationId: op,
      outcome: "APPLIED",
      intentSha256: "a".repeat(64),
      receiptSha256: "b".repeat(64),
    };
  vi.mocked(f.transport.receipt).mockResolvedValue({
    projection: "FULL",
    domainReceiptId,
    receipt,
  } as never);
  f.transport.finalizeSourceOperation = vi.fn(async () => ({
    captureVersion: 2 as const,
    slotId: slot.slotId,
    state: "COMPLETE" as const,
    errorCode: null,
  }));
  return { ...f, operation, slot, receipt, domainReceiptId };
}
it.each(["P1", "P2", "P3", "P4", "P5", "P6"] as const)(
  "recovers the same accepted %s operation and finishes its Source relation without redispatch",
  async (family) => {
    const f = await sourceFixture(family);
    await f.worker.push(f.operation);
    expect(f.transport.submit).not.toHaveBeenCalled();
    expect(f.repo.pending).toHaveBeenCalledWith(expect.anything(), op);
    expect(f.transport.finalizeSourceOperation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ accountId: actor, tripId: trip }),
      {
        captureVersion: 2,
        slotId: f.slot.slotId,
        operationId: op,
        intentSha256: f.receipt.intentSha256,
        domainReceiptId: f.domainReceiptId,
        receiptSha256: f.receipt.receiptSha256,
      },
    );
  },
);
it.each(["P1", "P2", "P3", "P4", "P5", "P6"] as const)(
  "retains accepted %s intent through Source finalization failure and retries only the relation",
  async (family) => {
    const f = await sourceFixture(family);
    vi.mocked(f.transport.finalizeSourceOperation!).mockRejectedValueOnce(
      Error("network lost"),
    );
    await expect(f.worker.push(f.operation)).rejects.toThrow("network lost");
    await f.worker.push(f.operation);
    expect(f.transport.submit).not.toHaveBeenCalled();
    expect(f.transport.finalizeSourceOperation).toHaveBeenCalledTimes(2);
  },
);

it.each(["P1", "P2", "P3", "P4", "P5", "P6"] as const)(
  "never resubmits an APPLIED Source %s when its owning receipt cannot be read",
  async (family) => {
    const f = await sourceFixture(family);
    vi.mocked(f.repo.pending).mockResolvedValue([
      { command: JSON.parse(f.operation.payloadJson), state: "APPLIED" },
    ] as never);
    vi.mocked(f.transport.receipt).mockResolvedValue(null);
    await expect(f.worker.push(f.operation)).rejects.toThrow(
      "CORE_ACCEPTED_RECEIPT_UNAVAILABLE",
    );
    expect(f.transport.submit).not.toHaveBeenCalled();
    expect(f.transport.capabilities).not.toHaveBeenCalled();
    expect(f.transport.finalizeSourceOperation).not.toHaveBeenCalled();
  },
);

it.each(["P1", "P2", "P3", "P4", "P5", "P6"] as const)(
  "dispatches only the prepared %s Source operation with Manual QA scope closed",
  async (family) => {
    const f = await sourceFixture(family),
      context = await f.repo.captureContext(trip);
    f.repo.resume = vi.fn();
    vi.mocked(f.transport.receipt).mockResolvedValue(null);
    vi.mocked(f.transport.capabilities).mockResolvedValue({
      ...coreClosedCapabilities,
      activationState: "ENABLED",
      enabledCommands: [family === "P2" ? "CREATE_SPARSE_FLIGHT" : "CREATE_ITEM"],
      enabledFamilies: [family],
      enabledAdmissionModes: ["REVIEWED_SOURCE"],
      sourceEvidenceAvailable: true,
    });
    vi.mocked(f.transport.submit).mockResolvedValue({
      projection: "FULL",
      domainReceiptId: f.domainReceiptId,
      receipt: f.receipt,
    } as never);
    const queue = {
      listPending: vi.fn(async () => [f.operation, { ...f.operation, id: randomUUID() }]),
      markProcessing: vi.fn(),
      markCompleted: vi.fn(),
    };
    const factory = vi
      .spyOn(queueModule, "createSyncOperationRepository")
      .mockReturnValue(queue as never);
    vi.stubEnv("EXPO_PUBLIC_OTR_NATIVE_TRIP_QA_SCOPE", "malformed");
    try {
      await createReviewedSourceOperationSync(
        {} as never,
        f.repo,
        f.transport,
        async () => actor,
        hash,
      )(context, op);
      expect(factory).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        expect.any(Function),
        undefined,
        { accountId: actor, tripId: trip, operationId: op },
      );
      expect(f.transport.submit).toHaveBeenCalledOnce();
      expect(f.transport.finalizeSourceOperation).toHaveBeenCalledOnce();
      expect(queue.markCompleted).toHaveBeenCalledExactlyOnceWith(op);
      expect(process.env.EXPO_PUBLIC_OTR_NATIVE_TRIP_QA_SCOPE).toBe("malformed");
    } finally {
      factory.mockRestore();
      vi.unstubAllEnvs();
    }
  },
);
it.each(["manual", "operation", "trip", "account", "target"])(
  "refuses %s mismatch before selecting a Source queue",
  async (reason) => {
    const f = reason === "manual" ? await fixture() : await sourceFixture("P3");
    if (reason === "target") {
      const pending = await f.repo.pending(await f.repo.captureContext(trip));
      (pending[0].command.target as { kind: string }).kind = "PERSON";
    }
    const context = await f.repo.captureContext(trip),
      factory = vi.spyOn(queueModule, "createSyncOperationRepository");
    try {
      await expect(
        createReviewedSourceOperationSync(
          {} as never,
          f.repo,
          f.transport,
          async () => (reason === "account" ? randomUUID() : actor),
          hash,
        )(
          reason === "trip" ? { ...context, tripId: randomUUID() } : context,
          reason === "operation" ? randomUUID() : op,
        ),
      ).rejects.toThrow();
      expect(factory).not.toHaveBeenCalled();
      expect(f.transport.submit).not.toHaveBeenCalled();
    } finally {
      factory.mockRestore();
    }
  },
);

it("retains a safe receipt-read phase without changing the error or sending a command", async () => {
  const f = await fixture();
  const error = Object.assign(new Error("OTR API read is unavailable."), {
    kind: "http",
    status: 503,
  });
  vi.mocked(f.transport.receipt).mockRejectedValue(error);
  await expect(f.worker.push(f.operation)).rejects.toBe(error);
  expect(error.message).toContain("CORE_RECEIPT_READ [http/503]");
  expect(f.transport.capabilities).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();
});

it("distinguishes capability read failure after an absent receipt and never submits", async () => {
  const f = await fixture();
  const error = Object.assign(new Error("OTR API read is unavailable."), {
    kind: "timeout",
  });
  vi.mocked(f.transport.capabilities).mockRejectedValue(error);
  await expect(f.worker.push(f.operation)).rejects.toBe(error);
  expect(error.message).toContain("CORE_CAPABILITIES_READ [timeout/none]");
  expect(f.transport.submit).not.toHaveBeenCalled();
});

it("keeps a non-writable error message from replacing the original failure", async () => {
  const f = await fixture();
  const error = new Error("read unavailable");
  Object.defineProperty(error, "message", { writable: false });
  expect(Object.isFrozen(error)).toBe(false);
  vi.mocked(f.transport.receipt).mockRejectedValue(error);
  await expect(f.worker.push(f.operation)).rejects.toBe(error);
  expect(f.transport.submit).not.toHaveBeenCalled();
});

it("identifies command submission errors even when the client calls them read errors", async () => {
  const f = await fixture();
  vi.mocked(f.transport.capabilities).mockResolvedValue({
    ...coreClosedCapabilities,
    activationState: "ENABLED",
    enabledCommands: ["CREATE_SPARSE_FLIGHT"],
    enabledAdmissionModes: ["MANUAL"],
    enabledFamilies: ["P2"],
  });
  const error = Object.assign(new Error("OTR API read is unavailable."), {
    kind: "http",
    status: 400,
  });
  vi.mocked(f.transport.submit).mockRejectedValue(error);
  await expect(f.worker.push(f.operation)).rejects.toBe(error);
  expect(error.message).toContain("CORE_SUBMIT [http/400]");
  expect(f.transport.submit).toHaveBeenCalledTimes(1);
});

const firstManualCreateStates = [
  { lastAttemptAt: null, state: "BLOCKED", failureCategory: null, skip: true },
  { lastAttemptAt: "2026-12-03T00:00:00Z", state: "BLOCKED", failureCategory: null, skip: false },
  { lastAttemptAt: undefined, state: "BLOCKED", failureCategory: null, skip: false },
  { lastAttemptAt: null, state: "IN_FLIGHT", failureCategory: null, skip: false },
  { lastAttemptAt: null, state: "BLOCKED", failureCategory: "UNKNOWN", skip: false },
] as const;
it.each([
  ...firstManualCreateStates.flatMap((input) => [
    { ...input, documentAdmission: undefined, predecessor: null },
    { ...input, documentAdmission: "MANUAL" as const, predecessor: null },
    { ...input, documentAdmission: "IMPORT" as const, predecessor: null, skip: false },
  ]),
  ...[randomUUID(), ""].map((predecessor) => ({
    ...firstManualCreateStates[0], documentAdmission: "MANUAL" as const, predecessor, skip: false,
  })),
])("uses preclaim history and durable intent state for the first manual create: %j", async (input) => {
  const f = await fixture(input.documentAdmission);
  const context = await f.repo.captureContext(trip);
  const [intent] = await f.repo.pending(context);
  vi.spyOn(f.repo, "pending").mockResolvedValue([{ ...intent, state: input.state, reconciled_revision: null }]);
  const operation = {
    ...f.operation,
    status: "PENDING" as const,
    claimOwner: "claim",
    attemptCount: 0,
    lastAttemptAt: input.lastAttemptAt,
    failureCategory: input.failureCategory,
    dependencyOperationId: input.predecessor,
  };
  const receipt = { operationId: op };
  const projection = { projection: "FULL", domainReceiptId: randomUUID(), receipt } as const;
  vi.mocked(f.transport.capabilities).mockResolvedValue({
    ...coreClosedCapabilities,
    activationState: "ENABLED",
    enabledCommands: [input.documentAdmission ? "CREATE_DOCUMENT_METADATA" : "CREATE_SPARSE_FLIGHT"],
    enabledAdmissionModes: ["MANUAL"],
    enabledFamilies: ["P2"],
  });
  if (input.skip) {
    vi.mocked(f.transport.submit).mockImplementation(async (_ctx, command, beforeFetch) => {
      expect(command).toEqual(intent.command);
      await beforeFetch?.(() => {});
      expect(f.repo.recordCoreDispatch).toHaveBeenCalledOnce();
      return projection as never;
    });
  } else vi.mocked(f.transport.receipt).mockResolvedValue(projection as never);
  await f.worker.push(operation);
  expect(f.transport.receipt).toHaveBeenCalledTimes(input.skip ? 0 : 1);
  expect(f.transport.submit).toHaveBeenCalledTimes(input.skip ? 1 : 0);
  expect(f.applyReceipt).toHaveBeenCalledOnce();
});

it("reads the original receipt before handling a fresh participation change with a predecessor", async () => {
  const f = await fixture("PARTICIPATION");
  const context = await f.repo.captureContext(trip);
  const [intent] = await f.repo.pending(context);
  vi.spyOn(f.repo, "pending").mockResolvedValue([{ ...intent, state: "PENDING", reconciled_revision: null }]);
  const receipt = { operationId: op };
  vi.mocked(f.transport.receipt).mockResolvedValue({
    projection: "FULL", domainReceiptId: randomUUID(), receipt,
  } as never);
  await f.worker.push({
    ...f.operation,
    status: "PENDING",
    claimOwner: "claim",
    attemptCount: 0,
    lastAttemptAt: null,
    failureCategory: null,
    dependencyOperationId: randomUUID(),
  });
  expect(f.transport.receipt).toHaveBeenCalledExactlyOnceWith(context, op);
  expect(f.transport.submit).not.toHaveBeenCalled();
  expect(f.applyReceipt).toHaveBeenCalledExactlyOnceWith(context, receipt);
});

it.each([
  { scenario: "LINK_EXPENSE", changed: { dependencyOperationId: "predecessor" } },
  { scenario: "LINK_EXPENSE", changed: { lastAttemptAt: "2026-12-04T00:00:00Z" } },
  { scenario: "LINK_EXPENSE", changed: { failureCategory: "UNKNOWN" } },
  { scenario: "UNLINK_EXPENSE", changed: {} },
  { scenario: "LEGACY_LINK", changed: {} },
] as const)("reconciles an original Expense relation outside the first-dispatch contract: %j", async ({ scenario, changed }) => {
  const f = await fixture(scenario);
  const context = await f.repo.captureContext(trip);
  const [intent] = await f.repo.pending(context);
  vi.spyOn(f.repo, "pending").mockResolvedValue([{ ...intent, state: "PENDING", reconciled_revision: null }]);
  const receipt = { operationId: op };
  vi.mocked(f.transport.receipt).mockResolvedValue({
    projection: "FULL", domainReceiptId: randomUUID(), receipt,
  } as never);
  await f.worker.push({
    ...f.operation,
    status: "PENDING",
    claimOwner: "claim",
    attemptCount: 0,
    lastAttemptAt: null,
    failureCategory: null,
    ...changed,
  });
  expect(f.transport.receipt).toHaveBeenCalledExactlyOnceWith(context, op);
  expect(f.transport.submit).not.toHaveBeenCalled();
  expect(f.applyReceipt).toHaveBeenCalledExactlyOnceWith(context, receipt);
});

it.each(["MANUAL", "PARTICIPATION", "LINK_EXPENSE"] as const)(
  "checks capabilities before first dispatch and recovers the original lost-response receipt (%s)",
  async (scenario) => {
    const f = await fixture(scenario);
    const context = await f.repo.captureContext(trip);
    const [intent] = await f.repo.pending(context);
    const pending = vi.spyOn(f.repo, "pending");
    pending.mockResolvedValue([{ ...intent, state: "PENDING", reconciled_revision: null }]);
    const operation = {
      ...f.operation,
      status: "PENDING" as const,
      claimOwner: "claim",
      attemptCount: 0,
      lastAttemptAt: null,
      failureCategory: null,
    };
    await expect(f.worker.push(operation)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
    expect(f.transport.submit).not.toHaveBeenCalled();

    vi.mocked(f.transport.capabilities).mockResolvedValue({
      ...coreClosedCapabilities,
      activationState: "ENABLED",
      enabledCommands: [scenario === "MANUAL" ? "CREATE_DOCUMENT_METADATA" : scenario === "PARTICIPATION" ? "SET_ITEM_PARTICIPATION" : scenario],
      enabledFamilies: ["P1"],
      enabledAdmissionModes: ["MANUAL"],
    });
    vi.mocked(f.transport.submit).mockImplementation(async (_context, command, beforeFetch) => {
      expect(command).toEqual(intent.command);
      await beforeFetch?.(() => {});
      expect(f.repo.recordCoreDispatch).toHaveBeenCalledOnce();
      throw new Error("response lost");
    });
    await expect(f.worker.push(operation)).rejects.toThrow("response lost");
    expect(f.transport.receipt).not.toHaveBeenCalled();
    expect(f.transport.submit).toHaveBeenCalledOnce();

    pending.mockResolvedValue([{ ...intent, state: "IN_FLIGHT", reconciled_revision: null }]);
    const retry = { ...operation, lastAttemptAt: "2026-12-04T00:00:00Z" };
    await expect(f.worker.push(retry)).rejects.toThrow("CORE_OUTCOME_UNKNOWN");
    expect(f.transport.receipt).toHaveBeenCalledExactlyOnceWith(context, op);
    expect(f.transport.submit).toHaveBeenCalledOnce();

    const receipt = { operationId: op };
    vi.mocked(f.transport.receipt).mockResolvedValue({
      projection: "FULL", domainReceiptId: randomUUID(), receipt,
    } as never);
    await f.worker.push(retry);
    expect(f.transport.submit).toHaveBeenCalledOnce();
    expect(f.applyReceipt).toHaveBeenCalledExactlyOnceWith(context, receipt);
  },
);

it("negotiates Reviewed Source against its exact durable operation", async () => {
  const f = await sourceFixture("P1");
  vi.mocked(f.transport.receipt).mockResolvedValue(null);
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  expect(f.transport.capabilities).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: actor, tripId: trip }),
    op,
  );
});

it.each([
  "SPARSE", "QUALIFIED", "P5", "Service", "ActiveBooking",
  "ImportCold", "ImportMissing", "ImportForeignOwner", "ManualCold", "ManualEditCold",
])(
  "authored Flight worker requires own SPARSE P2 under its current capability (%s)",
  async (kind) => {
    const f = await fixture();
    const { coreDateBoundary } = await import("../../domain/trip/tripCoreV2Temporal");
    const imported = kind.startsWith("Import");
    const cold = imported || kind === "ManualCold" || kind === "ManualEditCold";
    let refreshed = false;
    const command = {
      ...JSON.parse(f.operation.payloadJson),
      command: "SET_AUTHORED_FLIGHT_DETAILS",
      ...(imported && { admission: { mode: "IMPORT", sourceIntentId: null, policyVersion: null } }),
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
      payload: kind === "ManualEditCold" ? { patch: { flightNumberLiteral: "NZ5069" } } : {
        flightNumberLiteral: "NZ5069",
        origin: {
          airportCode: "AKL",
          name: "Auckland",
          terminal: null,
          time: coreDateBoundary("2026-12-14"),
        },
        destination: {
          airportCode: null,
          name: null,
          terminal: null,
          time: { ...coreDateBoundary("2026-12-14"), local_date: null },
        },
      },
    };
    f.operation.payloadJson = canonicalCoreJson(command as Json);
    f.repo.pending = async () => [{ command }] as never;
    f.transport.collection = vi.fn();
    f.repo.refresh = vi.fn(async () => {
      refreshed = true;
      return {} as never;
    });
    const visible = () => !cold || (refreshed && kind !== "ImportMissing");
    f.repo.readGraph = async () =>
      ({
        itinerary_events: visible() ? [
          {
            id,
            experience_family: kind === "P5" ? "P5" : "P2",
            owner_account_id: kind === "ImportForeignOwner" ? randomUUID() : actor,
          },
        ] : [],
        itinerary_transport_services: kind === "Service" ? [{ event_id: id }] : [],
        trip_booking_item_links:
          kind === "ActiveBooking" ? [{ item_id: id, active: true }] : [],
        trip_flight_intents: visible()
          ? [{ event_id: id, qualification: cold || kind === "P5" ? "SPARSE" : kind }]
          : [],
      }) as never;
    vi.mocked(f.transport.capabilities).mockResolvedValue({
      ...coreClosedCapabilities,
      activationState: "ENABLED",
      enabledFamilies: ["P2"],
      enabledCommands: ["SET_AUTHORED_FLIGHT_DETAILS"],
      enabledAdmissionModes: [imported ? "IMPORT" : "MANUAL"],
    });
    vi.mocked(f.transport.submit).mockResolvedValue({
      projection: "FULL",
      receipt: { outcome: "APPLIED" },
    } as never);
    const allowed = kind === "SPARSE" || kind === "ImportCold" || kind === "ManualCold";
    if (allowed)
      await expect(f.worker.push(f.operation)).resolves.toBeUndefined();
    else await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_FAMILY_CLOSED");
    expect(f.repo.refresh).toHaveBeenCalledTimes(cold && kind !== "ManualEditCold" ? 1 : 0);
    expect(f.transport.submit).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(f.transport.finalizeSourceOperation).toBeUndefined();
  },
);

async function instructionWorkerFixture(
  name: "APPEND_INSTRUCTION" | "CORRECT_INSTRUCTION",
) {
  const f = await fixture();
  const { applyCoreCommand, emptyCoreGraph } =
    await import("../../domain/trip/tripCoreV2Mutation");
  const { coreDateBoundary } = await import("../../domain/trip/tripCoreV2Temporal");
  const currentActor = {
    accountId: actor,
    tripId: trip,
    active: true,
    canManageShared: false,
    personId: null,
    personIds: [],
  };
  const manual = { mode: "MANUAL", sourceIntentId: null, policyVersion: null };
  const stamp = "2026-11-05T00:00:00Z";
  let graph = applyCoreCommand(
    emptyCoreGraph(),
    {
      contractVersion: 2,
      intentVersion: 2,
      operationId: randomUUID(),
      tripId: trip,
      command: "CREATE_ITEM",
      target: { kind: "ITEM", id },
      baseVector: [{ kind: "ITEM", id, revision: null }],
      admission: manual,
      payload: {
        family: "P3",
        core: { title: "QA stay" },
        schedule: {
          start: coreDateBoundary("2026-11-05"),
          end: coreDateBoundary("2026-11-07"),
        },
        ...coreDefaults("member"),
      },
    },
    currentActor,
    stamp,
  ).graph;
  const entryId = randomUUID(),
    newEntryId = randomUUID();
  const append = {
    contractVersion: 2,
    intentVersion: 2,
    operationId: op,
    tripId: trip,
    command: "APPEND_INSTRUCTION",
    target: { kind: "INSTRUCTION", id: entryId },
    baseVector: [
      { kind: "INSTRUCTION", id: entryId, revision: null },
      { kind: "ITEM", id, revision: 1 },
    ],
    admission: manual,
    payload: {
      itemId: id,
      section: "ARRIVAL",
      body: "Ring reception",
      sensitivity: "NORMAL",
      sourceRepresentationId: null,
      acl: { visibility: "GROUP", people: [] },
    },
  };
  if (name === "CORRECT_INSTRUCTION")
    graph = applyCoreCommand(
      graph,
      { ...append, operationId: randomUUID() },
      currentActor,
      stamp,
    ).graph;
  const command =
    name === "APPEND_INSTRUCTION"
      ? append
      : {
          ...append,
          command: name,
          baseVector: [
            { kind: "INSTRUCTION", id: entryId, revision: 1 },
            { kind: "INSTRUCTION", id: newEntryId, revision: null },
            { kind: "ITEM", id, revision: 2 },
          ].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`)),
          payload: {
            newEntryId,
            body: "Updated guidance",
            sensitivity: "NORMAL",
            acl: { visibility: "GROUP", people: [] },
          },
        };
  f.repo.pending = async () => [{ command }] as never;
  f.repo.acceptedSnapshot = vi
    .fn()
    .mockResolvedValue({ graph, actor: currentActor, certificate: { revision: 1 } });
  f.repo.manualInstructionEligibility = vi.fn().mockResolvedValue({ status: "UNPROVEN" });
  vi.mocked(f.transport.capabilities).mockResolvedValue({
    ...coreClosedCapabilities,
    activationState: "ENABLED",
    enabledCommands: [name],
    enabledAdmissionModes: ["MANUAL"],
    enabledFamilies: ["P3"],
  });
  vi.mocked(f.transport.submit).mockResolvedValue({
    projection: "FULL",
    domainReceiptId: randomUUID(),
    receipt: { operationId: op },
  } as never);
  return {
    ...f,
    graph,
    command,
    operation: {
      ...f.operation,
      entityId: entryId,
      payloadJson: canonicalCoreJson(command as unknown as Json),
    },
    openWorker: createCoreV2SyncWorker(
      f.repo,
      f.transport,
      async () => actor,
      hash,
      () => true,
    ),
    closedWorker: createCoreV2SyncWorker(f.repo, f.transport, async () => actor, hash),
  };
}
it.each(["APPEND_INSTRUCTION", "CORRECT_INSTRUCTION"] as const)(
  "uses actual P3 parent family instead of skipping its disabled capability for %s",
  async (name) => {
    const f = await instructionWorkerFixture(name);
    vi.mocked(f.transport.capabilities).mockResolvedValue({
      ...coreClosedCapabilities,
      activationState: "ENABLED",
      enabledCommands: [name],
      enabledAdmissionModes: ["MANUAL"],
      enabledFamilies: ["P1"],
    });
    await expect(f.openWorker.push(f.operation)).rejects.toThrow(
      name === "CORRECT_INSTRUCTION" ? "CORE_INSTRUCTION_SYNC_CLOSED" : "CORE_FAMILY_CLOSED",
    );
    expect(f.transport.submit).not.toHaveBeenCalled();
  },
);
it("keeps Instruction submissions closed by default even when remote command capability is present", async () => {
  const f = await instructionWorkerFixture("APPEND_INSTRUCTION");
  await expect(f.closedWorker.push(f.operation)).rejects.toThrow(
    "CORE_INSTRUCTION_SYNC_CLOSED",
  );
  expect(f.transport.submit).not.toHaveBeenCalled();
});
it("resolves a typed APPEND against a coherent authorized precommand snapshot without changing its queue identity", async () => {
  const f = await instructionWorkerFixture("APPEND_INSTRUCTION");
  await f.openWorker.push(f.operation);
  expect(f.transport.submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: actor, tripId: trip }),
    f.command, expect.any(Function), expect.any(Function));
  expect(f.operation.entityId).toBe(f.command.target.id);
  expect(f.operation.entityId).not.toBe(id);
});
it("blocks unresolved scope and optimistic post-command graphs without a second graph or rebase", async () => {
  const f = await instructionWorkerFixture("APPEND_INSTRUCTION");
  vi.mocked(f.repo.acceptedSnapshot).mockResolvedValue(null);
  await expect(f.openWorker.push(f.operation)).rejects.toThrow(
    "CORE_INSTRUCTION_SCOPE_UNRESOLVED",
  );
  const { applyCoreCommand } = await import("../../domain/trip/tripCoreV2Mutation");
  const a = {
    accountId: actor,
    tripId: trip,
    active: true,
    canManageShared: false,
    personId: null,
    personIds: [],
  };
  vi.mocked(f.repo.acceptedSnapshot).mockResolvedValue({
    graph: applyCoreCommand(f.graph, f.command, a, "2026-11-05T00:00:00Z").graph,
    actor: a,
    certificate: {},
  } as never);
  await expect(f.openWorker.push(f.operation)).rejects.toThrow(
    "CORE_INSTRUCTION_SCOPE_UNRESOLVED",
  );
  expect(f.transport.submit).not.toHaveBeenCalled();
});
it("keeps unproven queued CORRECT blocked rather than treating resolved family as provenance", async () => {
  const f = await instructionWorkerFixture("CORRECT_INSTRUCTION");
  await expect(f.openWorker.push(f.operation)).rejects.toThrow(
    "CORE_INSTRUCTION_SYNC_CLOSED",
  );
  expect(f.repo.manualInstructionEligibility).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();
});
it("recovers the original Instruction receipt before a closed new-submit gate or missing parent snapshot", async () => {
  const f = await instructionWorkerFixture("CORRECT_INSTRUCTION");
  const receipt = { operationId: op };
  vi.mocked(f.transport.receipt).mockResolvedValue({
    projection: "FULL",
    domainReceiptId: randomUUID(),
    receipt,
  } as never);
  await f.closedWorker.push(f.operation);
  expect(f.repo.acceptedSnapshot).not.toHaveBeenCalled();
  expect(f.transport.capabilities).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();
  expect(f.applyReceipt).toHaveBeenCalledWith(expect.anything(), receipt);
});

it("leaves a reviewed relationship pending until the original Item and Document are read back", async () => {
  const f = await fixture();
  const document = randomUUID();
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId: op,
    tripId: trip,
    command: "RECONCILE_ITEM_DOCUMENTS",
    target: { kind: "ITEM", id },
    baseVector: [
      { kind: "DOCUMENT", id: document, revision: 1 },
      { kind: "ITEM", id, revision: 1 },
    ],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: { add: [document], remove: [] },
  };
  f.repo.pending = async () => [{ command }] as never;
  f.repo.readGraph = async () => ({ itinerary_events: [{ id, experience_family: "P2" }] }) as never;
  let metadataReadback = false;
  f.repo.acceptedSnapshot = async () => ({
    graph: {
      itinerary_events: [{ id, semantic_revision: 1 }],
      trip_operational_documents: metadataReadback ? [{ id: document, revision: 1 }] : [],
    },
  }) as never;
  f.repo.refresh = vi.fn();
  f.transport.collection = vi.fn();
  vi.mocked(f.transport.capabilities).mockResolvedValue({
    ...coreClosedCapabilities,
    activationState: "ENABLED",
    enabledCommands: ["RECONCILE_ITEM_DOCUMENTS"],
    enabledFamilies: ["P1"],
    enabledAdmissionModes: ["MANUAL"],
  });
  vi.mocked(f.transport.submit).mockResolvedValue({
    projection: "FULL", domainReceiptId: randomUUID(),
    receipt: { outcome: "APPLIED" },
  } as never);
  const operation = { ...f.operation, payloadJson: canonicalCoreJson(command) };
  await expect(f.worker.push(operation)).rejects.toThrow("CORE_DOCUMENT_DEPENDENCY_PENDING");
  expect(f.transport.submit).not.toHaveBeenCalled();
  metadataReadback = true;
  await f.worker.push(operation);
  expect(f.transport.submit).toHaveBeenCalledTimes(1);
  expect(f.transport.submit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    command: "RECONCILE_ITEM_DOCUMENTS", operationId: op,
  }), expect.any(Function), expect.any(Function));
});

it("an UNKNOWN command reads its original receipt without repeating a POST", async () => {
  const f = await fixture();
  f.operation.failureCategory = "UNKNOWN";
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_OUTCOME_UNKNOWN");
  expect(f.transport.receipt).toHaveBeenCalledOnce();
  expect(f.transport.submit).not.toHaveBeenCalled();
});

async function itemDeleteFixture(family: "P1" | "P2" | "P3" | "P4" | "P5" | "P6" = "P6", baseRevision = 2) {
  const f = await fixture();
  const command = validateCoreCommand({
    contractVersion: 2,
    intentVersion: 2,
    operationId: op,
    tripId: trip,
    command: "DELETE_ITEM",
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: baseRevision }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: { reason: "Synthetic test", graphHash: "a".repeat(64) },
  });
  const operation = {
    ...f.operation,
    claimOwner: "test-claim",
    status: "PENDING" as const,
    baseVersion: baseRevision,
    attemptCount: 0,
    lastAttemptAt: null,
    payloadJson: canonicalCoreJson(command as unknown as Json),
  };
  const graph = emptyCoreGraph();
  graph.itinerary_events.push({
    id, trip_id: trip, owner_account_id: actor, semantic_revision: baseRevision,
    experience_family: family, visibility: "PRIVATE", participation_mode: "SELF",
  });
  const snapshot: CoreAcceptedSnapshot = {
    actor: { accountId: actor, tripId: trip, active: true, canManageShared: false, personId: null, personIds: [] },
    certificate: {
      epoch: randomUUID(), revision: "1", access_revision: 1, applied_generation: 1,
      actor_person_binding_hash: "a".repeat(64), roster_hash: "b".repeat(64),
      manifest_sha256: "c".repeat(64), ordinary_order_version: 1,
    },
    graph,
    participatingPersonIds: [],
  };
  const acceptedItemDeleteSnapshot = vi.fn(async () => snapshot as CoreAcceptedSnapshot | null);
  const hasAcceptedQueueDependency = vi.fn(async () => false);
  const refresh = vi.fn();
  const pending = vi.fn(async () => [{ command, state: "PENDING", reconciled_revision: null }]);
  Object.assign(f.repo, { pending, acceptedItemDeleteSnapshot, hasAcceptedQueueDependency, refresh });
  const receipt = { projection: "FULL", domainReceiptId: randomUUID(), receipt: { operationId: op } } as const;
  vi.mocked(f.transport.capabilities).mockResolvedValue({
    ...coreClosedCapabilities, activationState: "ENABLED", enabledCommands: ["DELETE_ITEM"],
    enabledFamilies: [family], enabledAdmissionModes: ["MANUAL"],
  });
  vi.mocked(f.transport.submit).mockImplementation(async (_context, _command, beforeFetch) => {
    await beforeFetch?.(() => undefined);
    return receipt as never;
  });
  return { ...f, command, operation, snapshot, pending, acceptedItemDeleteSnapshot, hasAcceptedQueueDependency, refresh, receipt };
}

it.each(["P1", "P2", "P3", "P4", "P5", "P6"] as const)(
  "admits an ordinary own %s delete only after the original receipt lookup and advertised family",
  async (family) => {
    const f = await itemDeleteFixture(family);
    await f.worker.push(f.operation);
    expect(f.transport.receipt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tripId: trip }), op);
    expect(f.transport.submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tripId: trip }), f.command, expect.any(Function), expect.any(Function),
    );
    expect(f.repo.recordCoreDispatch).toHaveBeenCalledOnce();
    expect(f.applyReceipt).toHaveBeenCalledWith(expect.objectContaining({ tripId: trip }), f.receipt.receipt);
    expect(vi.mocked(f.transport.receipt).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(f.transport.submit).mock.invocationCallOrder[0]);
  },
);

it("does not use another advertised family or a changed admission mode to send a delete", async () => {
  const f = await itemDeleteFixture("P2");
  vi.mocked(f.transport.capabilities).mockResolvedValue({
    ...coreClosedCapabilities, activationState: "ENABLED", enabledCommands: ["DELETE_ITEM"],
    enabledFamilies: ["P1"], enabledAdmissionModes: ["MANUAL"],
  });
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_FAMILY_CLOSED");
  expect(f.transport.submit).not.toHaveBeenCalled();

  const command = { ...f.command, admission: { ...f.command.admission, mode: "IMPORT" as const } };
  f.pending.mockResolvedValue([{ command, state: "PENDING", reconciled_revision: null }]);
  await expect(f.worker.push({
    ...f.operation, payloadJson: canonicalCoreJson(command as unknown as Json),
  })).rejects.toThrow("SCOPE_NOT_AUTHORIZED");
  expect(f.transport.submit).not.toHaveBeenCalled();
});

it("honors delegated group delete and rechecks permission before recording dispatch", async () => {
  const f = await itemDeleteFixture();
  Object.assign(f.snapshot.graph.itinerary_events[0], {
    owner_account_id: randomUUID(), visibility: "GROUP", participation_mode: "WHOLE_GROUP",
  });
  f.snapshot.actor.delegatedOrganizer = true;
  const downgraded = { ...f.snapshot, actor: { ...f.snapshot.actor, delegatedOrganizer: false } };
  f.acceptedItemDeleteSnapshot.mockResolvedValueOnce(f.snapshot).mockResolvedValueOnce(downgraded);
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_ITEM_DELETE_SCOPE_UNRESOLVED");
  expect(f.repo.recordCoreDispatch).not.toHaveBeenCalled();
  expect(f.applyReceipt).not.toHaveBeenCalled();

  vi.mocked(f.transport.submit).mockClear();
  f.acceptedItemDeleteSnapshot.mockResolvedValue(downgraded);
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_ITEM_DELETE_SCOPE_UNRESOLVED");
  expect(f.transport.submit).not.toHaveBeenCalled();

  f.acceptedItemDeleteSnapshot.mockResolvedValue(f.snapshot);
  f.snapshot.graph.itinerary_events[0].visibility = "PRIVATE";
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_ITEM_DELETE_SCOPE_UNRESOLVED");
  expect(f.transport.submit).not.toHaveBeenCalled();

  f.snapshot.graph.itinerary_events[0].visibility = "GROUP";
  await f.worker.push(f.operation);
  expect(f.repo.recordCoreDispatch).toHaveBeenCalledOnce();
});

it("keeps an offline create/delete dependency until the parent receipt and certified scope arrive", async () => {
  const f = await itemDeleteFixture("P3", 1);
  f.operation.dependencyOperationId = randomUUID();
  f.acceptedItemDeleteSnapshot.mockResolvedValueOnce(null);
  f.transport.collection = vi.fn();
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_PREDECESSOR_UNCONFIRMED");
  expect(f.hasAcceptedQueueDependency).toHaveBeenCalledWith(
    expect.objectContaining({ tripId: trip }), f.command, f.operation.dependencyOperationId,
  );
  expect(f.acceptedItemDeleteSnapshot).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();

  f.hasAcceptedQueueDependency.mockResolvedValue(true);
  await f.worker.push(f.operation);
  expect(f.refresh).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ tripId: trip }), { collection: f.transport.collection },
  );
  expect(f.transport.submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ tripId: trip }), f.command, expect.any(Function), expect.any(Function),
  );
});

it("retains an older delete base and the server's original graph conflict receipt", async () => {
  const f = await itemDeleteFixture("P4");
  f.snapshot.graph.itinerary_events[0].semantic_revision = 3;
  const conflict = { ...f.receipt.receipt, outcome: "CONFLICT", errorCode: "GRAPH_CHANGED" };
  vi.mocked(f.transport.submit).mockImplementation(async (_context, _command, beforeFetch) => {
    await beforeFetch?.(() => undefined);
    return { ...f.receipt, receipt: conflict } as never;
  });
  await f.worker.push(f.operation);
  expect(f.command.baseVector[0].revision).toBe(2);
  expect(f.transport.submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ tripId: trip }), f.command, expect.any(Function), expect.any(Function),
  );
  expect(f.applyReceipt).toHaveBeenCalledWith(expect.objectContaining({ tripId: trip }), conflict);
});

it("only looks for the original UNKNOWN delete receipt when its Item and role are no longer readable", async () => {
  const f = await itemDeleteFixture();
  const attempted = { ...f.operation, failureCategory: "UNKNOWN" as const, dependencyOperationId: randomUUID() };
  f.pending.mockResolvedValue([{ command: f.command, state: "IN_FLIGHT", reconciled_revision: null }]);
  f.acceptedItemDeleteSnapshot.mockResolvedValue(null);
  await expect(f.worker.push(attempted)).rejects.toThrow("CORE_OUTCOME_UNKNOWN");
  expect(f.transport.receipt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tripId: trip }), op);
  expect(f.hasAcceptedQueueDependency).not.toHaveBeenCalled();
  expect(f.transport.capabilities).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();

  vi.mocked(f.transport.receipt).mockResolvedValue(f.receipt as never);
  await f.worker.push(attempted);
  expect(f.applyReceipt).toHaveBeenCalledWith(expect.objectContaining({ tripId: trip }), f.receipt.receipt);
  expect(f.acceptedItemDeleteSnapshot).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();
});

it.each(["APPLIED", "CONFLICT", "REVIEW"])("does not repost a %s delete after an interrupted queue completion", async (state) => {
  const f = await itemDeleteFixture();
  f.pending.mockResolvedValue([{ command: f.command, state, reconciled_revision: null }]);
  await expect(f.worker.push(f.operation)).rejects.toThrow("CORE_ACCEPTED_RECEIPT_UNAVAILABLE");
  expect(f.transport.receipt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tripId: trip }), op);
  expect(f.transport.capabilities).not.toHaveBeenCalled();
  expect(f.transport.submit).not.toHaveBeenCalled();
});
