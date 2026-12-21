import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type { UniversalTaskActivity } from "@/data/api/universalImportContracts";
import {
  projectUniversalImportUpdates,
  readDefaultUniversalImportUpdates,
  reopenDefaultUniversalImportUpdate,
  importUpdateReadVersion,
} from "./universalImportUpdates";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import { advanceAccountGeneration } from "../auth/accountGeneration";
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
}));
const source = vi.hoisted(() => ({
  account: "",
  list: vi.fn(),
  read: vi.fn(),
  reopen: vi.fn(),
  accepted: vi.fn(),
}));
vi.mock("../auth/authRepository", () => ({
  requireActiveUserId: async () => source.account,
  requireAdoptedUserId: async () => source.account,
}));
vi.mock("./defaultCaptureSubmission", () => ({
  listDefaultCaptureJobs: source.list,
  reopenDefaultCaptureJob: source.reopen,
}));
vi.mock("./universalActivityReader", () => ({
  readDefaultUniversalActivities: source.read,
}));
vi.mock("../repositories/tripCoreSha256", () => ({ tripCoreSha256Hex: vi.fn() }));
vi.mock("../api/tripCoreV2Transport", () => ({ createCoreV2Transport: () => ({}) }));
vi.mock("./universalP1AdmissionConsumer", () => ({
  readUniversalAcceptedItems: source.accepted,
}));
beforeEach(() => {
  vi.resetAllMocks();
});
function fixture() {
  const accountId = randomUUID(),
    tripId = randomUUID(),
    batchId = randomUUID();
  const job = {
    batch: {
      accountId,
      batchId,
      jobId: randomUUID(),
      context: { tripPrior: { id: tripId } },
    },
    allInputsAccepted: true,
  } as CaptureJobReadModel;
  const activity: UniversalTaskActivity = {
    state: "RESULTS_READY",
    recordedAt: "2026-10-28T00:00:00Z",
    updatedAt: "2026-10-28T00:01:00Z",
    completedAt: "2026-10-28T00:01:00Z",
    attemptCount: 1,
    rowRevision: 3,
    waitReason: null,
  };
  const observations = { [batchId]: activity };
  return { accountId, tripId, batchId, job, activity, observations };
}
it("one stable Batch event changes in place on newer state and does not invent Save or Review", () => {
  const f = fixture();
  const first = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job, f.job],
    f.observations,
  );
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({
    id: `universal-import:${f.batchId}`,
    state: "RESULTS_READY",
    jobId: f.job.batch.jobId,
  });
  expect(first[0]).toHaveProperty("unread", true);
  expect(first[0]).not.toHaveProperty("saved");
  const next = projectUniversalImportUpdates(f.accountId, f.tripId, [f.job], {
    [f.batchId]: { ...f.activity, state: "STALE", rowRevision: 4 },
  });
  expect(next[0].id).toBe(first[0].id);
  expect(next[0].state).toBe("STALE");
});
it("excludes other Accounts/Trips, unaccepted and unobserved Batches", () => {
  const f = fixture();
  expect(
    projectUniversalImportUpdates(randomUUID(), null, [f.job], f.observations),
  ).toEqual([]);
  expect(
    projectUniversalImportUpdates(f.accountId, randomUUID(), [f.job], f.observations),
  ).toEqual([]);
  expect(
    projectUniversalImportUpdates(
      f.accountId,
      null,
      [{ ...f.job, allInputsAccepted: false }],
      f.observations,
    ),
  ).toEqual([]);
  expect(projectUniversalImportUpdates(f.accountId, null, [f.job], {})).toEqual([]);
});
it("routine pending, canceled and invalid status do not become notifications", () => {
  const f = fixture();
  for (const state of ["PENDING", "PROCESSING", "WAITING", "CANCELED", "FORGED"]) {
    expect(
      projectUniversalImportUpdates(f.accountId, null, [f.job], {
        [f.batchId]: { ...f.activity, state } as UniversalTaskActivity,
      }),
    ).toEqual([]);
  }
});
it("sorts actual server timestamps and removes an obsolete failed event when owning state becomes processing", () => {
  const f = fixture();
  expect(
    projectUniversalImportUpdates(f.accountId, null, [f.job], {
      [f.batchId]: { ...f.activity, state: "FAILED" },
    })[0].state,
  ).toBe("FAILED");
  expect(
    projectUniversalImportUpdates(f.accountId, null, [f.job], {
      [f.batchId]: { ...f.activity, state: "PROCESSING" },
    }),
  ).toEqual([]);
});

it("default source publishes only current Account observations and reopens the exact repository Batch", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([
    f.job,
    { ...f.job, batch: { ...f.job.batch, accountId: randomUUID() } },
  ]);
  source.read.mockImplementation(async (jobs, current, emit) => {
    expect(jobs).toEqual([f.job]);
    expect(current()).toBe(true);
    emit(f.batchId, f.activity);
  });
  const observed = vi.fn();
  await readDefaultUniversalImportUpdates(f.tripId, () => true, observed);
  expect(observed).toHaveBeenCalled();
  const [cards, context] = observed.mock.calls[0];
  source.reopen.mockResolvedValue(f.job);
  await expect(reopenDefaultUniversalImportUpdate(context, cards[0])).resolves.toBe(
    f.job,
  );
  expect(source.reopen).toHaveBeenCalledExactlyOnceWith(f.job.batch.jobId);
});
it("late status after an Account generation change cannot become an Update", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([f.job]);
  source.read.mockImplementation(async (_jobs, _current, emit) => {
    advanceAccountGeneration();
    emit(f.batchId, f.activity);
  });
  const observed = vi.fn();
  await expect(
    readDefaultUniversalImportUpdates(f.tripId, () => true, observed),
  ).rejects.toThrow();
  expect(observed).not.toHaveBeenCalled();
});
it("open rejects a replaced repository Batch and never repairs or dispatches it", async () => {
  const f = fixture();
  source.account = f.accountId;
  const context = await captureAccountRequestContext("", async () => f.accountId);
  const card = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job],
    f.observations,
  )[0];
  source.reopen.mockResolvedValue({
    ...f.job,
    batch: { ...f.job.batch, batchId: randomUUID() },
  });
  await expect(reopenDefaultUniversalImportUpdate(context, card)).rejects.toThrow(
    "UPDATES_SOURCE_UNAVAILABLE",
  );
  source.reopen.mockClear();
  await expect(
    reopenDefaultUniversalImportUpdate(context, { ...card, accountId: randomUUID() }),
  ).rejects.toThrow("UPDATES_SOURCE_UNAVAILABLE");
  expect(source.reopen).not.toHaveBeenCalled();
});
it("closed view does not emit or fetch any Task and open never crosses a late Account switch", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([f.job]);
  const observed = vi.fn();
  await readDefaultUniversalImportUpdates(f.tripId, () => false, observed);
  expect(source.read).not.toHaveBeenCalled();
  expect(observed).not.toHaveBeenCalled();
  const context = await captureAccountRequestContext("", async () => f.accountId);
  const card = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job],
    f.observations,
  )[0];
  source.reopen.mockImplementationOnce(async () => {
    source.account = randomUUID();
    advanceAccountGeneration();
    return f.job;
  });
  await expect(reopenDefaultUniversalImportUpdate(context, card)).rejects.toThrow();
});

it("projects completed Source saves into the same Batch event, never cross-account or incomplete records", () => {
  const f = fixture(),
    completed = {
      accountId: f.accountId,
      tripId: f.tripId,
      batchId: f.batchId,
      savedItemCount: 1,
      updatedAt: "2026-10-28T00:05:00Z",
    };
  const read = (value: unknown) =>
    projectUniversalImportUpdates(f.accountId, f.tripId, [f.job, f.job], f.observations, {
      [f.batchId]: value,
    } as never);
  const cards = read(completed);
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({
    id: `universal-import:${f.batchId}`,
    savedItemCount: 1,
    updatedAt: new Date(completed.updatedAt).toISOString(),
  });
  for (const altered of [
    { ...completed, accountId: randomUUID() },
    { ...completed, tripId: randomUUID() },
    { ...completed, batchId: randomUUID() },
    { ...completed, savedItemCount: 0 },
    { ...completed, savedItemCount: 65 },
    { ...completed, updatedAt: "invalid" },
  ])
    expect(read(altered)[0]).not.toHaveProperty("savedItemCount");
  expect(read(completed)[0]).toHaveProperty("unread", true);
});

it("only completed Source receipts upgrade the same observed Batch, with stable server time", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([f.job]);
  source.accepted.mockResolvedValue({
    i1: { itemId: "one", committedAt: "2026-10-28T00:05:00Z", sourceComplete: true },
    i2: { itemId: "two", committedAt: "2026-10-28T00:06:00Z" },
  });
  source.read.mockImplementation(async (_jobs, _current, emit, result) => {
    emit(f.batchId, f.activity);
    await result(f.job, { accountId: f.accountId, tripId: f.tripId, batchId: f.batchId });
  });
  const observed = vi.fn();
  await readDefaultUniversalImportUpdates(f.tripId, () => true, observed);
  const cards = observed.mock.calls.at(-1)![0];
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({
    id: `universal-import:${f.batchId}`,
    savedItemCount: 1,
    updatedAt: "2026-10-28T00:05:00.000Z",
  });
  source.accepted.mockResolvedValue({
    i1: { itemId: "one", committedAt: "2026-10-28T00:05:00Z" },
  });
  observed.mockClear();
  await readDefaultUniversalImportUpdates(f.tripId, () => true, observed);
  expect(observed.mock.calls.at(-1)![0][0]).not.toHaveProperty("savedItemCount");
});
it("a late completed receipt cannot escape the Account generation fence", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([f.job]);
  source.read.mockImplementation(async (_jobs, _current, emit, result) => {
    emit(f.batchId, f.activity);
    await result(f.job, { accountId: f.accountId, tripId: f.tripId, batchId: f.batchId });
  });
  source.accepted.mockImplementation(async () => {
    advanceAccountGeneration();
    return {
      i1: { itemId: "one", committedAt: "2026-10-28T00:05:00Z", sourceComplete: true },
    };
  });
  const observed = vi.fn();
  await expect(
    readDefaultUniversalImportUpdates(f.tripId, () => true, observed),
  ).rejects.toThrow();
  expect(observed.mock.calls).toHaveLength(1);
  expect(observed.mock.calls[0][0][0]).not.toHaveProperty("savedItemCount");
});

it("projects each completed saved receipt while later candidates are still reading", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([f.job]);
  const observed = vi.fn();
  source.read.mockImplementation(async (_jobs, _current, emit, result) => {
    emit(f.batchId, f.activity);
    await result(f.job, { accountId: f.accountId, tripId: f.tripId, batchId: f.batchId });
  });
  source.accepted.mockImplementation(async (_job, _result, deps) => {
    const first = {
      itemId: "one",
      operationId: "op-one",
      committedAt: "2026-10-28T00:05:00Z",
      sourceComplete: true,
    };
    deps.onAccepted("i1", first);
    expect(observed.mock.calls.at(-1)![0][0]).toMatchObject({
      id: `universal-import:${f.batchId}`,
      savedItemCount: 1,
    });
    deps.onAccepted("i2", {
      itemId: "two",
      operationId: "op-two",
      committedAt: "2026-10-28T00:06:00Z",
    });
    expect(observed.mock.calls.at(-1)![0][0].savedItemCount).toBe(1);
    advanceAccountGeneration();
    deps.onAccepted("i3", { ...first, itemId: "other-account-late" });
    expect(observed.mock.calls.at(-1)![0][0].savedItemCount).toBe(1);
    return { i1: first };
  });
  await expect(
    readDefaultUniversalImportUpdates(f.tripId, () => true, observed),
  ).rejects.toThrow();
});

it("adds only same-Account Batch display metadata without changing event time or identity", () => {
  const f = fixture();
  f.job.batch.createdAt = "2026-10-28T00:00:00Z";
  f.job.batch.inputs = [{ originalFilename: "photo.png", kind: "IMAGE" }] as never;
  const cards = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job, f.job],
    f.observations,
  );
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({
    sourceDisplayName: "photo.png",
    submittedAt: f.job.batch.createdAt,
    updatedAt: f.activity.updatedAt,
    id: `universal-import:${f.batchId}`,
  });
  expect(
    projectUniversalImportUpdates(randomUUID(), f.tripId, [f.job], f.observations),
  ).toEqual([]);
  const older = fixture();
  older.job.batch.accountId = f.accountId;
  older.job.batch.context.tripPrior = { id: f.tripId } as never;
  older.job.batch.createdAt = "2026-10-28T00:10:00Z";
  const sorted = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [older.job, f.job],
    {
      ...f.observations,
      [older.batchId]: { ...older.activity, updatedAt: "2026-10-28T00:00:30Z" },
    },
  );
  expect(sorted.map((card) => card.batchId)).toEqual([older.batchId, f.batchId]);
  expect(source.list).not.toHaveBeenCalled();
  expect(source.read).not.toHaveBeenCalled();
  f.job.batch.inputs = [{ originalFilename: null, kind: "TEXT" }] as never;
  expect(
    projectUniversalImportUpdates(f.accountId, f.tripId, [f.job], f.observations)[0],
  ).toMatchObject({ submittedText: true });
  f.job.batch.inputs = [];
  f.job.batch.createdAt = "invalid";
  const legacy = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job],
    f.observations,
  )[0];
  expect(legacy).not.toHaveProperty("sourceDisplayName");
  expect(legacy).not.toHaveProperty("submittedText");
  expect(legacy).not.toHaveProperty("submittedAt");
});

it("keeps assigned Account intake visible only in its actual Journey Updates", () => {
  const f = fixture();
  f.job.batch.context.tripPrior = null;
  f.job.assignedTripId = f.tripId;
  expect(
    projectUniversalImportUpdates(f.accountId, f.tripId, [f.job], f.observations),
  ).toHaveLength(1);
  expect(
    projectUniversalImportUpdates(f.accountId, randomUUID(), [f.job], f.observations),
  ).toEqual([]);
});

it("publishes scoped local intake before an unresolved Task read and reopens it without inventing a Task", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([
    f.job,
    { ...f.job, batch: { ...f.job.batch, accountId: randomUUID() } },
    { ...f.job, batch: { ...f.job.batch, context: { tripPrior: { id: randomUUID() } } } },
  ]);
  let finish!: () => void;
  source.read.mockImplementation(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  const local = vi.fn(),
    observed = vi.fn();
  const reading = readDefaultUniversalImportUpdates(
    f.tripId,
    () => true,
    observed,
    local,
  );
  await vi.waitFor(() => expect(local).toHaveBeenCalledOnce());
  expect(local.mock.calls[0][0]).toEqual([f.job]);
  expect(observed).not.toHaveBeenCalled();
  expect(projectUniversalImportUpdates(f.accountId, f.tripId, [f.job], {})).toEqual([]);
  source.reopen.mockResolvedValue(f.job);
  await expect(
    reopenDefaultUniversalImportUpdate(local.mock.calls[0][1], {
      accountId: f.accountId,
      tripId: f.tripId,
      batchId: f.batchId,
      jobId: f.job.batch.jobId,
    }),
  ).resolves.toBe(f.job);
  finish();
  await reading;
});

it("does not publish a local snapshot after a late Account switch or a closed view", async () => {
  for (const changed of ["account", "view"]) {
    const f = fixture();
    source.account = f.accountId;
    let current = true;
    source.list.mockImplementationOnce(async () => {
      if (changed === "account") {
        source.account = randomUUID();
        advanceAccountGeneration();
      } else current = false;
      return [f.job];
    });
    const local = vi.fn();
    await readDefaultUniversalImportUpdates(
      f.tripId,
      () => current,
      vi.fn(),
      local,
    ).catch(() => {});
    expect(local).not.toHaveBeenCalled();
    expect(source.read).not.toHaveBeenCalled();
  }
});

it("does not start Task hydration when the local snapshot callback closes its view", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([f.job]);
  let current = true;
  const observed = vi.fn();
  await readDefaultUniversalImportUpdates(
    f.tripId,
    () => current,
    observed,
    () => {
      current = false;
    },
  );
  expect(source.read).not.toHaveBeenCalled();
  expect(observed).not.toHaveBeenCalled();
});

it("V3 Updated feed distinguishes completed, ABSTAIN, Review, failure, waiting and UNKNOWN on one Batch ID", () => {
  const f = fixture();
  for (const state of [
    "complete",
    "empty",
    "attention",
    "confirmation",
    "waiting",
    "uncertain",
    "association",
  ] as const) {
    const rows = projectUniversalImportUpdates(
      f.accountId,
      f.tripId,
      [f.job, f.job],
      {},
      {},
      {
        [f.job.batch.batchId]: {
          state,
          saved: 0,
          resultCount: state === "complete" ? 1 : 0,
        },
      },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].attention).toBe(state === "attention" ? "REVIEW" : undefined);
    expect(rows[0].unread).toBe(!["waiting", "uncertain", "association"].includes(state));
    expect(rows[0].state).toBe(
      state === "uncertain"
        ? "UNKNOWN"
        : state === "association"
          ? "PROCESSING"
          : state === "waiting"
            ? "WAITING"
            : "RESULTS_READY",
    );
  }
  const failed = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job],
    {},
    {},
    { [f.job.batch.batchId]: { state: "attention", saved: 0, failedCount: 1 } },
  );
  expect(failed[0].attention).toBe("FAILURE");
  expect(failed[0].state).toBe("FAILED");
});

it("marking the observed material read never resolves Review and later material becomes unread", () => {
  const f = fixture();
  const activity = { state: "attention", saved: 0 } as const;
  const first = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job],
    {},
    {},
    { [f.job.batch.batchId]: activity },
  );
  const read = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job],
    {},
    {},
    { [f.job.batch.batchId]: activity },
    { [f.job.batch.batchId]: importUpdateReadVersion(first[0]) },
  );
  expect(read[0]).toMatchObject({ unread: false, attention: "REVIEW", activity });
  const changed = projectUniversalImportUpdates(
    f.accountId,
    f.tripId,
    [f.job],
    {},
    {},
    { [f.job.batch.batchId]: { state: "complete", saved: 1, resultCount: 1 } },
    { [f.job.batch.batchId]: importUpdateReadVersion(first[0]) },
  );
  expect(changed[0].unread).toBe(true);
  expect(changed[0].attention).toBeUndefined();
});

it("a Results-linked older Batch uses exact original Job lookup, never only the newest twenty", async () => {
  const f = fixture();
  source.account = f.accountId;
  f.job.batch.createdAt = "2026-10-01T00:00:00Z";
  source.reopen.mockResolvedValue(f.job);
  source.list.mockRejectedValue(new Error("UNEXPECTED_HISTORY_SCAN"));
  source.read.mockImplementation(async (_jobs, _current, _legacy, _result, v3) => {
    v3(f.batchId, { state: "complete", saved: 3, resultCount: 1 });
  });
  const observe = vi.fn();
  await readDefaultUniversalImportUpdates(f.tripId, () => true, observe, undefined, {
    batchId: f.batchId,
    jobId: f.job.batch.jobId,
  });
  expect(source.list).not.toHaveBeenCalled();
  expect(source.reopen).toHaveBeenCalledWith(f.job.batch.jobId);
  expect(observe.mock.calls.at(-1)?.[0]).toMatchObject([
    { batchId: f.batchId, savedItemCount: 1 },
  ]);
  expect(observe.mock.calls.at(-1)?.[0][0].attention).toBeUndefined();
  await expect(
    readDefaultUniversalImportUpdates(f.tripId, () => true, observe, undefined, {
      batchId: randomUUID(),
      jobId: f.job.batch.jobId,
    }),
  ).rejects.toThrow("UPDATES_SOURCE_UNAVAILABLE");
});

it("Core read failure removes complete observation coverage while a true Task UNKNOWN remains observed", async () => {
  const f = fixture();
  source.account = f.accountId;
  source.list.mockResolvedValue([f.job]);
  source.read.mockImplementation(async (_jobs, _current, _legacy, _result, v3) => {
    v3(f.batchId, { state: "checking", saved: 0 });
    v3(f.batchId, { state: "uncertain", saved: 0, unavailable: true });
  });
  const observe = vi.fn();
  await readDefaultUniversalImportUpdates(f.tripId, () => true, observe);
  expect(observe.mock.calls.at(-1)?.[2]).toEqual([]);
  expect(observe.mock.calls.at(-1)?.[0][0]).toMatchObject({
    batchId: f.batchId,
    state: "WAITING",
    activity: { unavailable: true },
    unread: false,
  });
  expect(observe.mock.calls.at(-1)?.[0][0].savedItemCount).toBeUndefined();
  source.read.mockImplementation(async (_jobs, _current, _legacy, _result, v3) => {
    v3(f.batchId, { state: "uncertain", saved: 0 });
  });
  await readDefaultUniversalImportUpdates(f.tripId, () => true, observe);
  expect(observe.mock.calls.at(-1)?.[2]).toEqual([f.batchId]);
  expect(observe.mock.calls.at(-1)?.[0][0]).toMatchObject({ state: "UNKNOWN", unread: false });
});
it("complete badge inventory reuses cursor paging and excludes other Trips while retaining personal intake", async () => {
  const f = fixture();
  source.account = f.accountId;
  const jobs = Array.from({ length: 101 }, (_, n) => ({
    ...f.job,
    batch: {
      ...f.job.batch,
      batchId: randomUUID(),
      jobId: randomUUID(),
      createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, 200 - n)).toISOString(),
    },
  }));
  const personal = {
    ...jobs[0],
    batch: { ...jobs[0].batch, context: { tripPrior: null } },
  };
  const foreignTrip = {
    ...jobs[1],
    batch: { ...jobs[1].batch, context: { tripPrior: { id: randomUUID() } } },
  };
  source.list
    .mockResolvedValueOnce([personal, foreignTrip, ...jobs.slice(2, 100)])
    .mockResolvedValueOnce([jobs[100]]);
  source.read.mockResolvedValue({});
  const local = vi.fn();
  await readDefaultUniversalImportUpdates(
    f.tripId,
    () => true,
    vi.fn(),
    local,
    undefined,
    true,
  );
  expect(source.list.mock.calls[0][0]).toEqual({ limit: 100 });
  expect(source.list.mock.calls[1][0]).toMatchObject({
    limit: 100,
    before: { batchId: jobs[99].batch.batchId, createdAt: jobs[99].batch.createdAt },
  });
  expect(local.mock.calls[0][0]).toHaveLength(100);
  expect(
    local.mock.calls[0][0].some((j: any) => j.batch.batchId === personal.batch.batchId),
  ).toBe(true);
  expect(
    local.mock.calls[0][0].some(
      (j: any) => j.batch.batchId === foreignTrip.batch.batchId,
    ),
  ).toBe(false);
});
