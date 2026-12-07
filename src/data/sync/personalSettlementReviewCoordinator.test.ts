import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClientError } from "@/data/api/client";

const mocks = vi.hoisted(() => ({ read: vi.fn(), applyRemote: vi.fn() }));
vi.mock("@/data/db/database", () => ({
  openDatabase: async () => ({ withTransactionAsync: async (run: () => Promise<void>) => run() }),
}));
vi.mock("@/data/auth/authRepository", () => ({
  requireActiveUserId: async () => "user-a",
}));
vi.mock("@/data/repositories/personalSettlementReviewRepository", () => ({
  createPersonalSettlementReviewRepository: () => ({ applyRemote: mocks.applyRemote }),
}));
vi.mock("./personalSettlementReviewTransport", () => ({
  createPersonalSettlementReviewTransport: () => ({ read: mocks.read }),
}));
vi.mock("./syncEngine", () => ({ createSyncEngine: vi.fn() }));
vi.mock("./syncOperationRepository", () => ({ createSyncOperationRepository: vi.fn() }));

// eslint-disable-next-line import/first
import { refreshPersonalSettlementReview } from "./personalSettlementReviewCoordinator";

describe("explicit Personal Settlement Review read", () => {
  beforeEach(() => vi.clearAllMocks());

  it("preserves cached Review and propagates the exact blocked 409 to explicit callers", async () => {
    const blocked = new ApiClientError(
      "blocked",
      "http",
      409,
      "SETTLEMENT_REVIEW_BLOCKED",
    );
    mocks.read.mockRejectedValue(blocked);
    await expect(refreshPersonalSettlementReview("journey-a")).rejects.toBe(blocked);
    expect(mocks.applyRemote).not.toHaveBeenCalled();
  });
});

it("does not apply Review after a response crosses A→B→A", async () => {
  vi.clearAllMocks();
  mocks.read.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    advanceAccountGeneration();
    return {};
  });
  await expect(refreshPersonalSettlementReview("same-journey")).rejects.toThrow(
    "Account changed",
  );
  expect(mocks.applyRemote).not.toHaveBeenCalled();
});

it("shares one Settlement Review request and keeps the scoped Retry-After deadline", async () => {
  vi.clearAllMocks();
  const now = vi.spyOn(Date, "now").mockReturnValue(0);
  try {
    const failure = new ApiClientError("unavailable", "http", 503, undefined, undefined, undefined, 90_000);
    mocks.read.mockRejectedValueOnce(failure).mockResolvedValue({});
    const onRequest = vi.fn();
    const calls = await Promise.allSettled([
      refreshPersonalSettlementReview("outage-journey", undefined, { onRequest }),
      refreshPersonalSettlementReview("outage-journey", undefined, { onRequest }),
    ]);
    expect(calls).toEqual([
      { status: "rejected", reason: failure },
      { status: "rejected", reason: failure },
    ]);
    expect(onRequest).toHaveBeenCalledOnce();
    expect(mocks.read).toHaveBeenCalledOnce();
    now.mockReturnValue(89_999);
    await expect(refreshPersonalSettlementReview("outage-journey")).rejects.toBe(failure);
    expect(mocks.read).toHaveBeenCalledOnce();

    await refreshPersonalSettlementReview("independent-journey");
    expect(mocks.read).toHaveBeenCalledTimes(2);
    now.mockReturnValue(90_000);
    await refreshPersonalSettlementReview("outage-journey");
    expect(mocks.read).toHaveBeenCalledTimes(3);
    expect(mocks.applyRemote).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
  }
});

it("performs a distinct read after a checkpoint when a preexisting read is still in flight", async () => {
  vi.clearAllMocks();
  let release!: (value: object) => void;
  mocks.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValue({});
  const beforeCheckpoint = refreshPersonalSettlementReview("checkpoint-journey");
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledOnce());
  const afterCheckpoint = refreshPersonalSettlementReview(
    "checkpoint-journey", undefined, { afterCheckpoint: true },
  );
  release({});
  await Promise.all([beforeCheckpoint, afterCheckpoint]);
  expect(mocks.read).toHaveBeenCalledTimes(2);
  expect(mocks.applyRemote).toHaveBeenCalledTimes(2);
});

it("dispatches 8 reads for the former 12-pull cadence during a ten-minute outage", async () => {
  vi.clearAllMocks();
  const now = vi.spyOn(Date, "now");
  const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  try {
    const failure = new ApiClientError("unavailable", "http", 503);
    mocks.read.mockRejectedValue(failure);
    for (const seconds of [0, 15, 45, 105, 165, 225, 285, 345, 405, 465, 525, 585]) {
      now.mockReturnValue(seconds * 1000);
      await expect(refreshPersonalSettlementReview("ten-minute-outage")).rejects.toBe(failure);
    }
    expect(mocks.read).toHaveBeenCalledTimes(8);
    expect(mocks.applyRemote).not.toHaveBeenCalled();
  } finally {
    now.mockRestore();
    random.mockRestore();
  }
});
