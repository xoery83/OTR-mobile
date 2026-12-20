import { beforeEach, expect, it, vi } from "vitest";
import { readTripHomeImports } from "./tripHomeImportsRead";

const qa = vi.hoisted(() => ({
  tripId: "trip",
  accountId: "account",
  list: vi.fn(),
  reopen: vi.fn(),
  retained: vi.fn(),
  exact: vi.fn(),
  localFacts: vi.fn(),
  submission: vi.fn(),
  revoked: vi.fn(),
}));

vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => 4 }));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountRequestContext: async () => ({ accountId: qa.accountId, generation: 4, tripId: qa.tripId }),
  assertAccountRequestContext: vi.fn(),
}));
vi.mock("@/data/auth/authRepository", () => ({ requireAdoptedUserId: vi.fn() }));
vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: async () => ({ readRevokedTripIds: qa.revoked }),
}));
vi.mock("@/data/operations/captureTripPrior", () => ({ readCaptureTripPrior: async () => ({ id: qa.tripId }) }));
vi.mock("@/data/operations/defaultCaptureSubmission", () => ({
  getDefaultCaptureSubmissionRepository: async () => ({ list: qa.list, reopen: qa.reopen }),
}));
vi.mock("@/data/operations/captureJobAssignment", () => ({}));
vi.mock("@/data/repositories/defaultLocalCaptureInboxRepository", () => ({}));
vi.mock("@/data/operations/defaultImportDocuments", () => ({
  getDefaultImportDocumentsRepository: async () => ({ list: async () => [] }),
}));
vi.mock("@/data/operations/localItemImportOriginals", () => ({
  localItemImportOriginals: async () => ({ metadata: async () => [] }),
}));
vi.mock("@/data/repositories/importSubmissionRepository", () => ({ readImportSubmission: qa.submission }));
vi.mock("@/data/operations/universalActivityReader", () => ({
  retainedImportActivity: qa.retained,
  retainedActionableImportJobs: () => ["recent", "older"],
}));
vi.mock("@/data/operations/universalV3Activity", () => ({
  readRetainedUniversalV3Results: qa.exact,
  projectV3ActivityFacts: qa.localFacts,
}));

const job = (jobId: string, tripId = qa.tripId) => ({
  batch: { jobId, accountId: qa.accountId, context: { tripPrior: { id: tripId } } },
});

beforeEach(() => {
  vi.resetAllMocks();
  qa.revoked.mockResolvedValue(new Set());
  qa.submission.mockResolvedValue(null);
  qa.list.mockResolvedValue([job("recent")]);
  qa.reopen.mockResolvedValue(job("older", "other-trip"));
  qa.retained.mockReturnValue({
    progress: { state: "confirmation", saved: 0, candidateCount: 1, reviewableCount: 1 },
    candidates: [{ candidateId: "candidate", documentIds: [] }],
  });
});

it("uses one scoped page and exact cached IDs, suppressing stale review after local save", async () => {
  qa.exact.mockResolvedValue({ observations: { candidate: "VERIFIED" }, operations: [], snapshot: {} });
  qa.localFacts.mockReturnValue({ resultCount: 1, updatedAt: "2026-12-04T00:00:00Z" });
  const read = await readTripHomeImports(qa.tripId, 4, false, () => true);
  expect(qa.list).toHaveBeenCalledExactlyOnceWith({ tripId: qa.tripId, limit: 24 },
    { tripId: qa.tripId, accountId: qa.accountId, generation: 4 });
  expect(qa.reopen.mock.calls.map(([id]) => id)).toEqual(["older"]);
  expect(read?.jobs).toMatchObject([{
    job: { batch: { jobId: "recent" } },
    progress: { state: "complete", reviewableCount: 0, resultCount: 1 },
  }]);
});

it("suppresses cached review while an original save is pending or its proof is unavailable", async () => {
  qa.exact.mockResolvedValueOnce({ observations: { candidate: "PENDING" }, operations: [], snapshot: {} })
    .mockResolvedValueOnce(null);
  qa.localFacts.mockReturnValue({ resultCount: 0 });
  expect((await readTripHomeImports(qa.tripId, 4, false, () => true))?.jobs[0].progress?.state).toBe("applying");
  expect((await readTripHomeImports(qa.tripId, 4, false, () => true))?.jobs[0].progress?.state).toBe("checking");
});

it("keeps an original save with unknown outcome out of the review action", async () => {
  qa.retained.mockReturnValue({
    progress: { state: "confirmation", saved: 0, candidateCount: 2, reviewableCount: 2 },
    candidates: ["a", "b"].map(candidateId => ({ candidateId, documentIds: [] })),
  });
  qa.exact.mockResolvedValue({ observations: { a: "OUTCOME_UNKNOWN", b: "UNCONFIRMED" },
    operations: [], snapshot: {} });
  qa.localFacts.mockReturnValue({ resultCount: 0 });
  expect((await readTripHomeImports(qa.tripId, 4, false, () => true))?.jobs[0].progress).toMatchObject({
    state: "uncertain", saveOutcomeUnknown: true, reviewableCount: 0, resultCount: 0,
  });
});

it("clears a cached unknown after independent original receipt readback", async () => {
  qa.retained.mockReturnValue({
    progress: { state: "uncertain", saveOutcomeUnknown: true, saved: 0, candidateCount: 1, reviewableCount: 0 },
    candidates: [{ candidateId: "candidate", documentIds: [] }],
  });
  qa.exact.mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ observations: { candidate: "VERIFIED" }, operations: [], snapshot: {} });
  qa.localFacts.mockReturnValue({ resultCount: 1 });
  expect((await readTripHomeImports(qa.tripId, 4, false, () => true))?.jobs[0].progress).toMatchObject({
    state: "uncertain", saveOutcomeUnknown: true,
  });
  const refreshed = (await readTripHomeImports(qa.tripId, 4, false, () => true))?.jobs[0].progress;
  expect(refreshed).toMatchObject({ state: "complete", resultCount: 1, reviewableCount: 0 });
  expect(refreshed?.saveOutcomeUnknown).toBeUndefined();
});

it("does not publish content after revocation during the read", async () => {
  qa.revoked.mockResolvedValueOnce(new Set()).mockResolvedValueOnce(new Set([qa.tripId]));
  await expect(readTripHomeImports(qa.tripId, 4, false, () => true)).resolves.toBeNull();
});

it("keeps a separately qualified confirmation visible only until the original batch is confirmed", async () => {
  qa.retained.mockReturnValue({
    progress: { state: "confirmation", saved: 0, confirmationPending: true, reviewableCount: 0,
      confirmationCandidateGroups: [["candidate"]] },
    candidates: [{ candidateId: "candidate", documentIds: [] }],
  });
  qa.exact.mockResolvedValue({ observations: { candidate: "UNCONFIRMED" }, operations: [], snapshot: {} });
  qa.localFacts.mockReturnValue({ resultCount: 0 });
  qa.submission.mockResolvedValueOnce({ confirmBeforeSave: true, confirmed: false })
    .mockResolvedValueOnce({ confirmBeforeSave: true, confirmed: true });
  const read = async () => (await readTripHomeImports(qa.tripId, 4, false, () => true))?.jobs[0].progress;
  expect(await read()).toMatchObject({ state: "confirmation", confirmationPending: true, reviewableCount: 0 });
  expect(await read()).toMatchObject({ state: "checking", reviewableCount: 0 });
});

it("hides cached confirmation if any member of its original grouped plan is pending or unknown", async () => {
  qa.retained.mockReturnValue({
    progress: { state: "confirmation", saved: 0, confirmationPending: true, reviewableCount: 0,
      confirmationCandidateGroups: [["a", "b"]], verificationRepresentatives: ["a"] },
    candidates: ["a", "b"].map(candidateId => ({ candidateId, documentIds: [] })),
  });
  qa.submission.mockResolvedValue({ confirmBeforeSave: true, confirmed: false });
  qa.exact.mockResolvedValueOnce({ observations: { a: "UNCONFIRMED", b: "PENDING" }, operations: [], snapshot: {} })
    .mockResolvedValueOnce({ observations: { a: "VERIFIED", b: "OUTCOME_UNKNOWN" }, operations: [], snapshot: {} })
    .mockResolvedValueOnce({ observations: { a: "VERIFIED", b: "UNCONFIRMED" }, operations: [], snapshot: {} });
  qa.localFacts.mockReturnValue({ resultCount: 0 });
  const read = async () => (await readTripHomeImports(qa.tripId, 4, false, () => true))?.jobs[0].progress;
  expect(await read()).toMatchObject({ state: "applying", reviewableCount: 0 });
  expect(await read()).toMatchObject({ state: "uncertain", saveOutcomeUnknown: true, reviewableCount: 0 });
  qa.submission.mockResolvedValue({ confirmBeforeSave: true, confirmed: true });
  qa.localFacts.mockReturnValue({ resultCount: 1 });
  expect(await read()).toMatchObject({ state: "complete", reviewableCount: 0, resultCount: 1 });
});
