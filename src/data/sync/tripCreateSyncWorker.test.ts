import { advanceAccountGeneration } from "../auth/accountGeneration";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { SyncOperation } from "./syncOperationRepository";
import {
  createTripCreateSyncWorker,
  createTripCreateSyncCoordinator,
} from "./tripCreateSyncWorker";
import type { TripCreateTransport } from "./tripCreateTransport";
import type { TripRepository } from "../repositories/tripRepository";

const actor = randomUUID();
function fixture() {
  const request = {
    operationId: randomUUID(),
    tripId: randomUUID(),
    name: "Harbour",
    destination: null,
    startDate: null,
    endDate: null,
  };
  const result = {
    ...request,
    actorAccountId: actor,
    ownerPersonId: randomUUID(),
    coreEpoch: randomUUID(),
    coreRevision: 1,
    coreAccessRevision: 1,
  };
  const operation = {
    id: request.operationId,
    tripId: request.tripId,
    entityType: "TRIP",
    entityId: request.tripId,
    operationType: "CREATE_TRIP",
    idempotencyKey: request.operationId,
    payloadJson: JSON.stringify({
      tripId: request.tripId,
      name: request.name,
      destination: request.destination,
      startDate: request.startDate,
      endDate: request.endDate,
    }),
    ownerUserId: actor,
  } as SyncOperation;
  const repository = {
    acceptCreate: vi.fn<TripRepository["acceptCreate"]>(),
    resumeCreateTrips: vi.fn(async () => {}),
  };
  const transport = {
    receipt: vi.fn(async () => null),
    create: vi.fn(async () => result),
  } as TripCreateTransport;
  return {
    request,
    result,
    operation,
    repository,
    transport,
    worker: createTripCreateSyncWorker(repository, transport, async () => actor),
  };
}
it("checks a durable receipt before sending once, then applies only matched owning context", async () => {
  const f = fixture();
  vi.mocked(f.transport.receipt).mockResolvedValueOnce(f.result);
  await f.worker.push(f.operation);
  expect(f.transport.create).not.toHaveBeenCalled();
  expect(f.repository.acceptCreate).toHaveBeenCalledWith(
    f.result,
    expect.objectContaining({ accountId: actor }),
  );
  const g = fixture();
  await g.worker.push(g.operation);
  expect(g.transport.create).toHaveBeenCalledWith(
    expect.objectContaining({ accountId: actor }),
    g.request,
  );
  expect(g.repository.acceptCreate).toHaveBeenCalledWith(
    g.result,
    expect.objectContaining({ accountId: actor }),
  );
});
it("keeps an ambiguous create unresolved until receipt lookup on retry", async () => {
  const f = fixture();
  vi.mocked(f.transport.create).mockRejectedValueOnce(new Error("response lost"));
  await expect(f.worker.push(f.operation)).rejects.toThrow("response lost");
  expect(f.repository.acceptCreate).not.toHaveBeenCalled();
  vi.mocked(f.transport.receipt).mockResolvedValueOnce(f.result);
  await f.worker.push(f.operation);
  expect(f.transport.create).toHaveBeenCalledTimes(1);
  expect(f.repository.acceptCreate).toHaveBeenCalledOnce();
});

it("recovers the exact accepted Create after response loss even when profile preparation would fail", async () => {
  const f = fixture();
  const prepareCreate = vi.fn(async () => {});
  const worker = createTripCreateSyncWorker(f.repository, f.transport, async () => actor,
    undefined, prepareCreate);
  vi.mocked(f.transport.create).mockRejectedValueOnce(new Error("response lost"));
  await expect(worker.push(f.operation)).rejects.toThrow("response lost");
  expect(f.transport.receipt).toHaveBeenCalledBefore(prepareCreate);
  expect(prepareCreate).toHaveBeenCalledBefore(vi.mocked(f.transport.create));
  expect(f.repository.acceptCreate).not.toHaveBeenCalled();

  prepareCreate.mockRejectedValue(new Error("profile service unavailable"));
  vi.mocked(f.transport.receipt).mockResolvedValueOnce(f.result);
  await worker.push(f.operation);
  expect(f.transport.receipt).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: actor }), f.operation.id);
  expect(prepareCreate).toHaveBeenCalledOnce();
  expect(f.transport.create).toHaveBeenCalledOnce();
  expect(f.repository.acceptCreate).toHaveBeenCalledWith(f.result, expect.objectContaining({ accountId: actor }));
});

it("does not submit a fresh Create if profile preparation fails or the account changes", async () => {
  const f = fixture();
  const prepareCreate = vi.fn(async () => {});
  const worker = createTripCreateSyncWorker(f.repository, f.transport, async () => actor,
    undefined, prepareCreate);
  prepareCreate.mockRejectedValueOnce(new Error("profile service unavailable"));
  await expect(worker.push(f.operation)).rejects.toThrow("profile service unavailable");
  prepareCreate.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    advanceAccountGeneration();
  });
  await expect(worker.push(f.operation)).rejects.toThrow("Account changed");
  expect(f.transport.receipt).toHaveBeenCalledTimes(2);
  expect(f.transport.create).not.toHaveBeenCalled();
  expect(f.repository.acceptCreate).not.toHaveBeenCalled();
});
it("rejects another actor or changed payload before local acceptance", async () => {
  const f = fixture();
  await expect(
    f.worker.push({ ...f.operation, ownerUserId: randomUUID() }),
  ).rejects.toThrow("TRIP_CREATE_ACCOUNT_MISMATCH");
  vi.mocked(f.transport.receipt).mockResolvedValueOnce({
    ...f.result,
    name: "Different",
  });
  await expect(f.worker.push(f.operation)).rejects.toThrow(
    "TRIP_CREATE_RECEIPT_MISMATCH",
  );
  expect(f.repository.acceptCreate).not.toHaveBeenCalled();
});
it("keeps dedicated queue dormant until explicit port enablement", async () => {
  const f = fixture();
  const queue = {
    listPending: vi.fn(async () => []),
    markCompleted: vi.fn(),
    markRetryable: vi.fn(),
    markProcessing: vi.fn(),
  };
  const closed = createTripCreateSyncCoordinator(queue, f.worker, f.repository);
  expect(await closed.run("AUTHENTICATED_ONLINE")).toEqual({
    status: "closed",
    processedCount: 0,
  });
  expect(f.repository.resumeCreateTrips).not.toHaveBeenCalled();
  const enabled = createTripCreateSyncCoordinator(
    queue,
    f.worker,
    f.repository,
    () => true,
  );
  expect((await enabled.run("AUTHENTICATED_ONLINE")).processedCount).toBe(0);
  expect(f.repository.resumeCreateTrips).toHaveBeenCalledOnce();
});

it("rejects Account ABA while a targeted Create resumes before any queue or transport dispatch", async () => {
  const f = fixture();
  f.repository.resumeCreateTrips.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    advanceAccountGeneration();
  });
  const queue = {
    listPending: vi.fn(async () => []),
    markCompleted: vi.fn(),
    markRetryable: vi.fn(),
    markProcessing: vi.fn(),
  };
  const runner = createTripCreateSyncCoordinator(
    queue,
    f.worker,
    f.repository,
    () => true,
    {
      accountId: actor,
      tripId: f.request.tripId,
      operationId: f.request.operationId,
    },
  );
  await expect(runner.run("AUTHENTICATED_ONLINE")).rejects.toThrow("Account changed");
  expect(queue.listPending).not.toHaveBeenCalled();
  expect(f.transport.receipt).not.toHaveBeenCalled();
  expect(f.transport.create).not.toHaveBeenCalled();
  expect(f.repository.acceptCreate).not.toHaveBeenCalled();
});
