import { describe, expect, it, vi } from "vitest";

import {
  createSyncEngine,
  nextSyncAttemptAt,
  syncFailureDetails,
  SyncConflictError,
  SyncDependencyError,
} from "./syncEngine";
import { ApiClientError, createApiClient } from "@/data/api/client";
import { z } from "zod";
import type { SyncOperation } from "./syncOperationRepository";

const operation: SyncOperation = {
  id: "operation-1",
  ownerUserId: "user-a",
  tripId: "trip-1",
  entityType: "expense",
  entityId: "expense-1",
  operationType: "create",
  idempotencyKey: "key-1",
  baseVersion: null,
  payloadJson: "{}",
  status: "PENDING",
  attemptCount: 0,
  nextAttemptAt: null,
  createdAt: "2026-09-09T00:00:00.000Z",
  updatedAt: "2026-09-09T00:00:00.000Z",
};

describe("sync engine", () => {
  it.each(["CORE_V2_COMMAND", "CREATE_TRIP", "UPDATE_TRIP_METADATA", "TRIP_PERSON_CLOUD_CREATE"])(
    "leaves %s to its explicitly scoped coordinator",
    async (kind) => {
      const push = vi.fn(),
        repository = {
          listPending: async () => [{ ...operation, operationType: kind }],
          markProcessing: vi.fn(),
          markCompleted: vi.fn(),
          markRetryable: vi.fn(),
        };
      expect(
        (await createSyncEngine(repository, { push }).run("AUTHENTICATED_ONLINE"))
          .processedCount,
      ).toBe(0);
      expect(push).not.toHaveBeenCalled();
    },
  );
  it("does not run durable operations without online auth", async () => {
    const repository = {
      listPending: vi.fn(),
      markProcessing: vi.fn(),
      markCompleted: vi.fn(),
      markRetryable: vi.fn(),
    };
    const engine = createSyncEngine(repository, { push: vi.fn() }, vi.fn());

    await expect(engine.run("AUTHENTICATED_OFFLINE")).resolves.toEqual({
      status: "paused_auth",
      processedCount: 0,
    });
    expect(repository.listPending).not.toHaveBeenCalled();
  });

  it("delegates lifecycle and preserves retry metadata in the repository", async () => {
    const repository = {
      listPending: vi.fn().mockResolvedValue([operation]),
      markProcessing: vi.fn().mockResolvedValue(undefined),
      markCompleted: vi.fn().mockResolvedValue(undefined),
      markRetryable: vi.fn().mockResolvedValue(undefined),
    };
    const nextAttemptAt = "2026-09-09T00:01:00.000Z";
    const engine = createSyncEngine(
      repository,
      { push: vi.fn().mockRejectedValue(new ApiClientError("offline", "network")) },
      () => nextAttemptAt,
    );

    await engine.run("AUTHENTICATED_ONLINE");

    expect(repository.markProcessing).toHaveBeenCalledWith("operation-1");
    expect(repository.markRetryable).toHaveBeenCalledWith(
      "operation-1",
      expect.objectContaining({ message: "offline" }),
      nextAttemptAt,
    );
  });

  it("uses Retry-After as a lower bound only for an already retryable write", async () => {
    const nextAttemptAt = "2026-09-09T00:01:00.000Z";
    const serverDeadline = "2026-09-09T00:04:00.000Z";
    const cases = [
      { status: 429, hint: Date.parse(serverDeadline), expected: serverDeadline },
      { status: 503, hint: Date.parse(nextAttemptAt) - 1, expected: nextAttemptAt },
      { status: 503, hint: Number.MAX_SAFE_INTEGER, expected: nextAttemptAt },
      { status: 409, hint: Date.parse(serverDeadline), expected: nextAttemptAt },
    ];

    for (const { status, hint, expected } of cases) {
      const error = new ApiClientError("unavailable", "http", status, undefined, undefined, undefined, hint);
      const repository = {
        listPending: async () => [operation],
        markProcessing: vi.fn(),
        markCompleted: vi.fn(),
        markRetryable: vi.fn(),
        markConflict: vi.fn(),
      };
      const push = vi.fn().mockRejectedValue(error);
      const settleOperation = vi.fn();
      await createSyncEngine(repository, { push }, () => nextAttemptAt).run("AUTHENTICATED_ONLINE");
      await createSyncEngine({ ...repository, settleOperation }, { push }, () => nextAttemptAt)
        .run("AUTHENTICATED_ONLINE");

      expect(settleOperation).toHaveBeenCalledExactlyOnceWith(operation, error, expected);
      if (status === 409) {
        expect(repository.markConflict).toHaveBeenCalledExactlyOnceWith(operation.id, error);
        expect(repository.markRetryable).not.toHaveBeenCalled();
      } else {
        expect(repository.markRetryable).toHaveBeenCalledExactlyOnceWith(operation.id, error, expected);
      }
      expect(repository.markCompleted).not.toHaveBeenCalled();
      expect(push.mock.calls).toEqual([[operation], [operation]]);
    }
  });

  it("retries local dependency ordering instead of terminally failing it", async () => {
    const repository = {
      listPending: vi.fn().mockResolvedValue([operation]),
      markProcessing: vi.fn(),
      markCompleted: vi.fn(),
      markRetryable: vi.fn(),
      markDependencyBlocked: vi.fn(),
      markFailed: vi.fn(),
    };
    await createSyncEngine(
      repository,
      { push: vi.fn().mockRejectedValue(new SyncDependencyError("create first")) },
      () => "2026-09-09T00:01:00.000Z",
    ).run("AUTHENTICATED_ONLINE");

    expect(repository.markDependencyBlocked).toHaveBeenCalledWith("operation-1", undefined, "create first");
    expect(repository.markRetryable).not.toHaveBeenCalled();
    expect(repository.markFailed).not.toHaveBeenCalled();
  });

  it("leaves operations for another entity untouched", async () => {
    const repository = {
      listPending: vi.fn().mockResolvedValue([operation]),
      markProcessing: vi.fn(),
      markCompleted: vi.fn(),
      markRetryable: vi.fn(),
    };
    const worker = { push: vi.fn() };
    const engine = createSyncEngine(
      repository,
      worker,
      vi.fn(),
      (candidate) => candidate.entityType === "itinerary",
    );

    await engine.run("AUTHENTICATED_ONLINE");

    expect(worker.push).not.toHaveBeenCalled();
    expect(repository.markProcessing).not.toHaveBeenCalled();
  });

  it("records conflicts as terminal queue state instead of retrying or completing", async () => {
    const repository = {
      listPending: vi.fn().mockResolvedValue([operation]),
      markProcessing: vi.fn(),
      markCompleted: vi.fn(),
      markConflict: vi.fn(),
      markRetryable: vi.fn(),
    };
    await createSyncEngine(
      repository,
      { push: vi.fn().mockRejectedValue(new SyncConflictError("conflict")) },
      vi.fn(),
    ).run("AUTHENTICATED_ONLINE");

    expect(repository.markConflict).toHaveBeenCalledWith(
      operation.id,
      expect.objectContaining({ message: "conflict" }),
    );
    expect(repository.markCompleted).not.toHaveBeenCalled();
    expect(repository.markRetryable).not.toHaveBeenCalled();
  });

  it("never dispatches the same stale operation again after an unparseable HTTP 409", async () => {
    let pending = true;
    const repository = {
      listPending: async () => pending ? [operation] : [],
      markProcessing: vi.fn(),
      markCompleted: vi.fn(),
      markConflict: vi.fn(async () => { pending = false; }),
      markRetryable: vi.fn(),
    };
    const fetchImplementation = vi.fn(async () => new Response("Conflict", { status: 409 }));
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 4096,
      fetchImplementation,
    });
    const engine = createSyncEngine(repository, {
      push: async () => { await client.post("/trips", {}, z.unknown()); },
    });

    await engine.run("AUTHENTICATED_ONLINE");
    await engine.run("AUTHENTICATED_ONLINE");
    expect(fetchImplementation).toHaveBeenCalledOnce();
    expect(repository.markConflict).toHaveBeenCalledWith(
      operation.id,
      expect.objectContaining({ status: 409 }),
    );
    expect(repository.markRetryable).not.toHaveBeenCalled();
  });

  it("uses bounded exponential backoff with jitter", () => {
    const now = Date.parse("2026-09-13T00:00:00.000Z");
    expect(Date.parse(nextSyncAttemptAt(1, now, 0.5)) - now).toBe(30_000);
    expect(Date.parse(nextSyncAttemptAt(2, now, 0.5)) - now).toBe(60_000);
    expect(Date.parse(nextSyncAttemptAt(20, now, 0.5)) - now).toBe(4 * 24 * 60 * 60_000);
  });

  it.each([
    [new Error("plain"), "retryable", "UNKNOWN"],
    [
      new ApiClientError("invalid response", "validation"),
      "retryable",
      "RESPONSE_INVALID",
    ],
    [new ApiClientError("offline", "network"), "retryable", "NETWORK"],
    [new ApiClientError("slow", "timeout"), "retryable", "TIMEOUT"],
    [new ApiClientError("limited", "http", 429), "retryable", "RATE_LIMIT"],
    [new ApiClientError("down", "http", 503), "retryable", "SERVER"],
    [new ApiClientError("refresh", "http", 401), "auth", "AUTH"],
    [
      new ApiClientError("invalid", "http", 422, "INVALID_PAYLOAD"),
      "terminal",
      "VALIDATION",
    ],
    [
      new ApiClientError("denied", "http", 403, "TRIP_WRITE_FORBIDDEN"),
      "terminal",
      "PERMISSION",
    ],
    [new ApiClientError("unknown 4xx", "http", 422), "retryable", "UNKNOWN"],
    [new ApiClientError("conflict", "http", 409), "conflict", "CONFLICT"],
    [new ApiClientError("invalid conflict response", "validation", 409), "conflict", "CONFLICT"],
  ])("classifies %s as %s/%s", (error, classification, category) => {
    expect(syncFailureDetails(error)).toEqual({ classification, category });
  });

  it("claims once across concurrent wake-ups and terminally fails validation", async () => {
    let claimed = false;
    const repository = {
      listPending: vi.fn().mockResolvedValue([operation]),
      markProcessing: vi.fn(),
      claim: vi.fn(async () => (claimed ? false : (claimed = true))),
      markCompleted: vi.fn(),
      markRetryable: vi.fn(),
      markFailed: vi.fn(),
    };
    const worker = {
      push: vi
        .fn()
        .mockRejectedValue(new ApiClientError("bad", "http", 422, "INVALID_PAYLOAD")),
    };
    const engine = createSyncEngine(repository, worker);
    await Promise.all([
      engine.run("AUTHENTICATED_ONLINE"),
      engine.run("AUTHENTICATED_ONLINE"),
    ]);
    expect(worker.push).toHaveBeenCalledOnce();
    expect(repository.markFailed).toHaveBeenCalledOnce();
    expect(repository.markRetryable).not.toHaveBeenCalled();
  });
});

it.each([
  "TRIP_NORMAL_READBACK",
  "TRIP_METADATA_DEFERRED",
  "TRIP_COVER_LOCAL_SAVE",
  "TRIP_DESTINATIONS_LOCAL_SAVE",
  "C_PREPARE_CONFIRMATION",
  "C_EXECUTE_EVENT_SLOT",
  "C_FINALIZE_EVENT_SLOT",
  "C_ADMIT_CAPTURE_SOURCE",
  "C_REVOKE_EVENT_SLOT",
])("keeps %s closed even with a permissive scheduler filter", async (operationType) => {
  const repository = {
    listPending: vi.fn().mockResolvedValue([{ ...operation, operationType }]),
    markProcessing: vi.fn(),
    markCompleted: vi.fn(),
    markRetryable: vi.fn(),
    claim: vi.fn(),
  };
  const worker = { push: vi.fn() };
  const engine = createSyncEngine(repository, worker, vi.fn(), () => true);
  await expect(engine.run("AUTHENTICATED_ONLINE")).resolves.toEqual({
    status: "syncing",
    processedCount: 0,
  });
  expect(repository.claim).not.toHaveBeenCalled();
  expect(worker.push).not.toHaveBeenCalled();
});

it("requires approved scoped claim/finalization before selecting intelligence wakes", async () => {
  const repository = {
    listPending: vi.fn(async () => [
      { ...operation, operationType: "INTELLIGENCE_CONTINUATION_WAKE" },
    ]),
    markProcessing: vi.fn(),
    markCompleted: vi.fn(),
    markRetryable: vi.fn(),
  };
  const worker = { push: vi.fn() };
  await createSyncEngine(repository, worker, vi.fn(), () => true).run(
    "AUTHENTICATED_ONLINE",
  );
  expect(worker.push).not.toHaveBeenCalled();
  expect(repository.markProcessing).not.toHaveBeenCalled();
});

// A manual generic retry must never expose an uninstalled Person writer.
it("keeps local Person creation closed even with a permissive consumer", async () => {
  const push = vi.fn();
  const repository = {
    listPending: async () => [{ ...operation, operationType: "TRIP_PERSON_CREATE" }],
    markProcessing: vi.fn(),
    markCompleted: vi.fn(),
    markRetryable: vi.fn(),
  };
  expect(
    (
      await createSyncEngine(repository, { push }, undefined, () => true).run(
        "AUTHENTICATED_ONLINE",
      )
    ).processedCount,
  ).toBe(0);
  expect(push).not.toHaveBeenCalled();
});
