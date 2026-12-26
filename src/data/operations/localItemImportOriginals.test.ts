import { createHash, randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { emptyCoreGraph } from "../../domain/trip/tripCoreV2Mutation";
import { localImportDocumentId } from "../../domain/trip/universalImportIdentity";
import type { CaptureJobReadModel } from "../../domain/capture/captureSubmission";
import type { CoreAcceptedSnapshot } from "../repositories/tripCoreV2Repository";
import { localItemImportOriginals } from "./localItemImportOriginals";

const h = vi.hoisted(() => ({
  accountId: "",
  generation: 4,
  snapshot: null as CoreAcceptedSnapshot | null,
  pendingDocuments: [] as Awaited<ReturnType<ReturnType<typeof import("../repositories/tripCoreV2Repository")["createTripCoreV2Repository"]>["readItemDocumentPresentation"]>>["pending"],
  files: new Map<string, Uint8Array>(),
  read: vi.fn(),
  jobs: [] as CaptureJobReadModel[],
  retained: vi.fn(),
  task: vi.fn(),
  submission: vi.fn(),
  retainTask: vi.fn(),
  pending: vi.fn(),
  coreCapabilities: vi.fn(),
  originalName: vi.fn(),
  captureHandoff: vi.fn(),
  pickedBytes: new Uint8Array(),
  closePicked: vi.fn(),
}));
vi.mock("../auth/accountGeneration", () => ({
  getAccountGeneration: () => h.generation,
}));
vi.mock("../auth/authRepository", () => ({
  requireAdoptedUserId: async () => h.accountId,
}));
vi.mock("../db/database", () => ({
  readInitializedDatabase: async () => ({
    getFirstAsync: h.originalName,
    getAllAsync: async () => [],
  }),
}));
vi.mock("../repositories/tripCoreSha256", () => ({
  tripCoreSha256Hex: async (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex"),
}));
vi.mock("../repositories/tripCoreV2Repository", () => ({
  createTripCoreV2Repository: () => ({
    captureContext: async (tripId: string) => ({
      accountId: h.accountId,
      generation: h.generation,
      tripId,
    }),
    acceptedSnapshot: async () => h.snapshot,
    readItemDocumentPresentation: async () => ({ accepted: h.snapshot, pending: h.pendingDocuments }),
    pending: h.pending,
    retainedReceipt: async () => null,
  }),
}));
vi.mock("../api/universalImportTransport", () => ({
  createUniversalImportTransport: () => ({ localFirstCapability: h.task }),
}));
vi.mock("../api/tripCoreV2Transport", () => ({
  createCoreV2Transport: () => ({ capabilities: h.coreCapabilities }),
}));
vi.mock("../repositories/importSubmissionRepository", () => ({
  readImportSubmission: h.submission,
  retainImportTaskObservation: h.retainTask,
}));
vi.mock("./universalV3Activity", async (original) => ({
  ...(await original<typeof import("./universalV3Activity")>()),
  readV3UnknownCandidates: async () => new Set<string>(),
}));
vi.mock("./defaultImportDocuments", () => ({
  getDefaultImportDocumentsRepository: async () => ({ read: h.retained }),
}));
vi.mock("./defaultCaptureSubmission", () => ({
  getDefaultCaptureSubmissionRepository: async () => ({
    list: async () => h.jobs,
    reopen: async (id: string) => h.jobs.find((job) => job.batch.jobId === id),
  }),
}));
vi.mock("../repositories/defaultLocalCaptureInboxRepository", () => ({
  getDefaultLocalCaptureInboxRepository: async () => ({ getForSourceHandoff: h.captureHandoff }),
}));
vi.mock("../../native/captureUriReader", () => ({
  openCaptureUriReader: async () => {
    let read = false;
    return {
      sizeHint: h.pickedBytes.length,
      read: async () => {
        if (read) return null;
        read = true;
        return h.pickedBytes;
      },
      close: h.closePicked,
    };
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID }));
vi.mock("expo-file-system", () => ({
  Paths: { document: "app-private" },
  Directory: class {
    create() {}
    path: string;
    constructor(...parts: string[]) {
      this.path = parts.join("/");
    }
  },
  File: class {
    path: string;
    constructor(directory: { path: string }, name: string) {
      this.path = directory.path + "/" + name;
    }
    get uri() {
      return this.path;
    }
    create() {
      h.files.set(this.path, new Uint8Array());
    }
    write(bytes: Uint8Array) {
      h.files.set(this.path, new Uint8Array(bytes));
    }
    delete() {
      h.files.delete(this.path);
    }
    async move(target: { path: string }) {
      const bytes = h.files.get(this.path)!;
      h.files.delete(this.path);
      this.path = target.path;
      h.files.set(this.path, bytes);
    }
    get exists() {
      return h.files.has(this.path);
    }
    get size() {
      return h.files.get(this.path)?.length;
    }
    async bytes() {
      h.read(this.path);
      return h.files.get(this.path);
    }
  },
}));

const account = randomUUID(),
  member = randomUUID(),
  trip = randomUUID(),
  item = randomUUID();
const bytes = new TextEncoder().encode("Harbour workshop");
const digest = createHash("sha256").update(bytes).digest("hex");
const id = localImportDocumentId(account, trip, digest);
const path = "app-private/import-originals/" + account + "/" + digest;
const reader = () => localItemImportOriginals(trip, item, 4);

beforeEach(() => {
  h.submission.mockReset().mockResolvedValue(null);
  h.retainTask.mockReset();
  h.accountId = account;
  h.generation = 4;
  h.files.clear();
  h.pendingDocuments = [];
  h.jobs = [];
  h.retained.mockReset();
  h.task.mockReset().mockResolvedValue({
    localFirst: true,
    existing: { state: "REVIEW_READY", candidates: [] },
  });
  h.pending.mockReset().mockResolvedValue([]);
  h.coreCapabilities.mockReset().mockRejectedValue(Error("OFFLINE"));
  h.originalName.mockReset().mockResolvedValue(null);
  h.captureHandoff.mockReset();
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://otr.test.invalid");
  h.read.mockReset();
  h.closePicked.mockReset();
  h.pickedBytes = bytes;
  const graph = emptyCoreGraph();
  graph.itinerary_events.push({
    id: item,
    trip_id: trip,
    visibility: "GROUP",
    owner_account_id: member,
  });
  graph.trip_operational_documents.push({
    id,
    trip_id: trip,
    visibility: "PRIVATE",
    owner_account_id: account,
    custody: "LOCAL_ONLY",
    title: "retained.txt",
    media_type: "text/plain",
    sha256: digest,
    byte_size: bytes.length,
  });
  graph.trip_item_document_links.push({
    item_id: item,
    document_id: id,
    trip_id: trip,
    active: true,
  });
  h.snapshot = {
    graph,
    actor: {
      active: true,
      accountId: account,
      tripId: trip,
      personId: null,
      personIds: [],
      canManageShared: false,
    },
    certificate: {
      epoch: randomUUID(),
      revision: "1",
      access_revision: 1,
      applied_generation: 1,
      actor_person_binding_hash: digest,
      roster_hash: digest,
      manifest_sha256: digest,
      ordinary_order_version: 0,
    },
    participatingPersonIds: [],
  };
});

it("lists and opens the owner’s original linked to a readable Item only on the holding device", async () => {
  h.files.set(path, bytes);
  const scoped = await reader();
  expect(await scoped.list()).toMatchObject([{ id, title: "retained.txt" }]);
  expect(h.read).not.toHaveBeenCalled();
  expect(await scoped.original(id)).toMatchObject({
    document: { id, sha256: digest },
    bytes,
  });
  expect(h.read).toHaveBeenCalledExactlyOnceWith(path);
});

it("keeps the retained original filename and verified bytes when the display title changes", async () => {
  h.files.set(path, bytes);
  h.snapshot!.graph.trip_operational_documents[0].title = "Renamed reservation";
  h.originalName.mockResolvedValue({ title: "retained.txt" });
  const scoped = await reader();
  expect(await scoped.metadata()).toMatchObject([{ id, title: "Renamed reservation" }]);
  expect(await scoped.original(id)).toMatchObject({
    document: { id, title: "Renamed reservation", originalFilename: "retained.txt" },
    bytes,
  });
  expect(h.originalName).toHaveBeenCalledWith(expect.stringContaining("CREATE_DOCUMENT_METADATA"), account, trip, id);
});
it("does not substitute the renamed title for an unknown original filename", async () => {
  h.files.set(path, bytes);
  const document = h.snapshot!.graph.trip_operational_documents[0];
  document.title = "Renamed reservation";
  document.field_state = { "trip_operational_documents.title": {
    changed_revision: 2, state: "KNOWN", origin: "MANUAL", protected: false, evidence_ref: null,
  } };
  const scoped = await reader();
  expect(await scoped.original(id)).toMatchObject({ document: { originalFilename: "" }, bytes });
});
it("hides the attachment when the current device lacks the original", async () => {
  const scoped = await reader();
  expect(await scoped.list()).toEqual([]);
  expect(await scoped.original(id)).toBeNull();
  expect(h.read).not.toHaveBeenCalled();
});

it("denies another Member even when stale metadata and matching bytes exist", async () => {
  h.files.set(path, bytes);
  h.accountId = member;
  h.snapshot!.actor.accountId = member;
  h.snapshot!.graph.trip_operational_documents[0].visibility = "GROUP";
  const scoped = await reader();
  expect(await scoped.list()).toEqual([]);
  expect(await scoped.original(id)).toBeNull();
  expect(h.read).not.toHaveBeenCalled();
});

it.each(["wrong-id", "wrong-trip", "unlinked", "hidden-item", "inactive"])(
  "rejects %s before reading the device file",
  async (invalid) => {
    h.files.set(path, bytes);
    const { graph, actor } = h.snapshot!;
    if (invalid === "wrong-id") {
      graph.trip_operational_documents[0].id = member;
      graph.trip_item_document_links[0].document_id = member;
    }
    if (invalid === "wrong-trip") actor.tripId = member;
    if (invalid === "unlinked") graph.trip_item_document_links[0].active = false;
    if (invalid === "hidden-item") graph.itinerary_events[0].hidden_at = "2026-11-10";
    if (invalid === "inactive") actor.active = false;
    const scoped = await reader();
    expect(await scoped.list()).toEqual([]);
    expect(await scoped.original(invalid === "wrong-id" ? member : id)).toBeNull();
    expect(h.read).not.toHaveBeenCalled();
  },
);

it("rechecks the current relationship and fails closed on same-length corrupt bytes or account change", async () => {
  h.files.set(path, bytes);
  const scoped = await reader();
  expect(await scoped.list()).toHaveLength(1);
  h.snapshot!.graph.trip_item_document_links[0].active = false;
  expect(await scoped.original(id)).toBeNull();
  h.snapshot!.graph.trip_item_document_links[0].active = true;
  h.files.set(path, new Uint8Array(bytes.length));
  await expect(scoped.original(id)).rejects.toThrow("IMPORT_ORIGINAL_INTEGRITY");
  h.files.set(path, bytes);
  h.generation += 1;
  await expect(scoped.original(id)).rejects.toThrow("Account changed");
});

it("does not expose bytes if the association is revoked during the device read", async () => {
  h.files.set(path, bytes);
  h.read.mockImplementationOnce(() => {
    h.snapshot!.graph.trip_item_document_links[0].active = false;
  });
  const scoped = await reader();
  expect(await scoped.original(id)).toBeNull();
});

it("directory metadata survives missing local bytes and does not require an Item link", async () => {
  h.snapshot!.graph.trip_item_document_links = [];
  const directory = await localItemImportOriginals(trip, undefined, 4);
  expect(await directory.metadata()).toMatchObject([
    { id, title: "retained.txt", visibility: "PRIVATE" },
  ]);
  expect(await directory.original(id)).toBeNull();
  expect(h.read).not.toHaveBeenCalled();
  expect(await (await reader()).list()).toEqual([]);
});
it("directory metadata cannot expose another Account's private document", async () => {
  h.accountId = member;
  h.snapshot!.actor.accountId = member;
  expect(await (await localItemImportOriginals(trip, undefined, 4)).metadata()).toEqual(
    [],
  );
});

it("projects actual direct links once, independently of file availability and Batch membership", async () => {
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  Object.assign(h.snapshot!.graph.itinerary_events[0], {
    title: "Existing stay",
    experience_family: "P3",
    start_local_date: "2026-11-14",
    start_local_time: "16:30:00",
    authored_label: "Harbour Hotel",
  });
  h.snapshot!.graph.trip_item_document_links.push({
    ...h.snapshot!.graph.trip_item_document_links[0],
  });
  expect(await scoped.relationships(id)).toEqual([
    {
      id: item,
      title: "Existing stay",
      family: "P3",
      date: "2026-11-14",
      time: "16:30:00",
      place: "Harbour Hotel",
    },
  ]);
  h.snapshot!.graph.itinerary_events[0].hidden_at = "2026-11-14";
  expect(await scoped.relationships(id)).toEqual([]);
  expect(h.read).not.toHaveBeenCalled();
});

it("does not expose an unreadable Item through a Document link", async () => {
  h.snapshot!.graph.itinerary_events[0].visibility = "PRIVATE";
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect(await scoped.relationships(id)).toEqual([]);
  expect(await scoped.relationships(randomUUID())).toEqual([]);
});

it("maps only accepted original identity and exact Account/Trip to real Batch, never filename proximity", async () => {
  const job = (accountId: string, tripId: string, sha: string, state = "ACCEPTED") =>
    ({
      batch: {
        accountId,
        jobId: randomUUID(),
        batchId: randomUUID(),
        createdAt: "2026-11-14T10:00:00.000Z",
        context: { tripPrior: { id: tripId } },
      },
      inputs: [{ state, contentSha256: sha, contentByteCount: bytes.length }],
    }) as unknown as CaptureJobReadModel;
  const exact = job(account, trip, digest);
  h.jobs = [
    exact,
    job(member, trip, digest),
    job(account, member, digest),
    job(account, trip, "a".repeat(64)),
    job(account, trip, digest, "PENDING"),
  ];
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect(await scoped.batches(id)).toMatchObject([
    { jobId: exact.batch.jobId, documents: [{ id }] },
  ]);
  expect(await scoped.batches(randomUUID())).toEqual([]);
  expect(h.read).not.toHaveBeenCalled();
});

it("reopens the same results for an inbox batch assigned to this Trip after intake", async () => {
  function inboxJob() {
    return {
      batch: { jobId: randomUUID(), batchId: randomUUID(), accountId: account, context: {} },
      allInputsAccepted: true,
      inputs: [{
        captureId: randomUUID(), payloadId: randomUUID(), state: "ACCEPTED",
        contentSha256: digest, contentByteCount: bytes.length,
      }],
    } as unknown as CaptureJobReadModel;
  }
  const assigned = inboxJob(), otherTrip = inboxJob(), changed = inboxJob();
  h.jobs = [assigned, otherTrip, changed];
  h.captureHandoff.mockImplementation(async (captureId) => {
    const job = h.jobs.find((entry) => entry.inputs[0].captureId === captureId)!;
    return { capture: {
      accountId: account, id: captureId, payloadId: job.inputs[0].payloadId,
      tripId: job === otherTrip ? member : trip,
      sha256: job === changed ? "a".repeat(64) : digest, byteCount: bytes.length,
    } };
  });
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect(await scoped.batches(id)).toMatchObject([
    { jobId: assigned.batch.jobId, batchId: assigned.batch.batchId, documents: [{ id }] },
  ]);
  await expect(scoped.batchResults(otherTrip.batch.jobId, otherTrip.batch.batchId))
    .rejects.toThrow("DOCUMENTS_SCOPE_MISMATCH");
  expect(h.task).not.toHaveBeenCalled();
  expect(await scoped.batchResults(assigned.batch.jobId, assigned.batch.batchId))
    .toMatchObject({ state: "REVIEW_READY" });
  expect(h.task).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: account, tripId: trip }),
    assigned.batch.batchId,
  );
});

it("keeps legitimately shared metadata discoverable without granting the other Member original access", async () => {
  h.accountId = member;
  h.snapshot!.actor.accountId = member;
  h.snapshot!.graph.trip_operational_documents[0].visibility = "GROUP";
  h.files.set(path, bytes);
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect(await scoped.metadata()).toMatchObject([
    { id, canOpenOriginal: false, localAvailable: false },
  ]);
  expect(await scoped.original(id)).toBeNull();
  expect(await scoped.batches(id)).toEqual([]);
  expect(h.read).not.toHaveBeenCalled();
});

it("includes a same-Batch retained original without a Core Item or Document, using its existing private reader", async () => {
  const captureId = randomUUID(),
    payloadId = randomUUID(),
    otherSha = "b".repeat(64);
  const retained = {
    captureId,
    payloadId,
    sha256: otherSha,
    byteCount: 5,
    tripId: null,
    accountId: account,
    originalFilename: "abstain.txt",
  };
  h.retained.mockImplementation(async (_context, directory) => {
    if (directory === "TRIP") throw Error("DOCUMENTS_NOT_FOUND");
    return retained;
  });
  h.jobs = [
    {
      batch: {
        accountId: account,
        jobId: randomUUID(),
        batchId: randomUUID(),
        createdAt: "2026-11-14T10:00:00.000Z",
        context: { tripPrior: { id: trip } },
      },
      inputs: [
        { state: "ACCEPTED", contentSha256: digest, contentByteCount: bytes.length },
        {
          state: "ACCEPTED",
          contentSha256: otherSha,
          contentByteCount: 5,
          captureId,
          payloadId,
        },
      ],
    },
  ] as unknown as CaptureJobReadModel[];
  const batches = await (await localItemImportOriginals(trip, undefined, 4)).batches(id);
  expect(batches[0].documents).toHaveLength(1);
  expect(batches[0].otherOriginals).toEqual([retained]);
  expect(h.retained).toHaveBeenLastCalledWith(
    expect.objectContaining({ accountId: account, tripId: "" }),
    "PERSONAL_INBOX",
    captureId,
  );
  h.retained.mockResolvedValue({ ...retained, payloadId: randomUUID() });
  expect(
    (await (await localItemImportOriginals(trip, undefined, 4)).batches(id))[0]
      .otherOriginals,
  ).toEqual([]);
  expect(h.read).not.toHaveBeenCalled();
});

it("reads same-Batch results through the existing GET and formal Receipt projection, without a dispatch/save path", async () => {
  const jobId = randomUUID(),
    batchId = randomUUID();
  h.jobs = [
    {
      batch: { jobId, batchId, accountId: account, context: { tripPrior: { id: trip } } },
    },
  ] as CaptureJobReadModel[];
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect(await scoped.batchResults(jobId, batchId)).toMatchObject({
    state: "REVIEW_READY",
    items: [],
    observations: {},
  });
  expect(h.task).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: account, tripId: trip }),
    batchId,
  );
  h.task.mockResolvedValue({ localFirst: true, existing: { state: "OUTCOME_UNKNOWN" } });
  expect(await scoped.batchResults(jobId, batchId)).toEqual({
    state: "OUTCOME_UNKNOWN",
    items: [],
  });
  const retained = randomUUID(), hidden = randomUUID();
  h.snapshot!.graph.itinerary_events = [
    { id: retained, trip_id: trip, visibility: "GROUP", owner_account_id: account },
    { id: hidden, trip_id: trip, visibility: "GROUP", owner_account_id: account, hidden_at: "2026-11-29" },
  ];
  expect(await scoped.batchResults(jobId, batchId, [retained, hidden])).toMatchObject({
    state: "OUTCOME_UNKNOWN", items: [], retainedItemIds: [retained],
  });
  h.snapshot = null;
  expect(await scoped.batchResults(jobId, batchId, [retained])).not.toHaveProperty("retainedItemIds");
  expect(h.pending).not.toHaveBeenCalled();
  expect(h.read).not.toHaveBeenCalled();
});
it("refuses mismatched Batch identity before querying task results and rejects an Account change during GET", async () => {
  const jobId = randomUUID(),
    batchId = randomUUID();
  h.jobs = [
    {
      batch: { jobId, batchId, accountId: account, context: { tripPrior: { id: trip } } },
    },
  ] as CaptureJobReadModel[];
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  await expect(scoped.batchResults(jobId, randomUUID())).rejects.toThrow(
    "DOCUMENTS_SCOPE_MISMATCH",
  );
  expect(h.task).not.toHaveBeenCalled();
  h.task.mockImplementationOnce(async () => {
    h.generation++;
    return { localFirst: false };
  });
  await expect(scoped.batchResults(jobId, batchId)).rejects.toThrow("Account changed");
});

it("reacquires only the exact original locally, retaining document/link/operation identity", async () => {
  const before = JSON.stringify(h.snapshot);
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect((await scoped.metadata())[0].localAvailable).toBe(false);
  await scoped.restoreOriginalFromUri(id, "file:///selected-original");
  expect(h.closePicked).toHaveBeenCalledOnce();
  expect((await scoped.metadata())[0].localAvailable).toBe(true);
  expect((await scoped.original(id))?.bytes).toEqual(bytes);
  expect(JSON.stringify(h.snapshot)).toBe(before);
  expect([...h.files.keys()]).toEqual([path]);
  expect(h.task).not.toHaveBeenCalled();
});
it("wrong bytes or a different Account cannot restore/replace a Document original", async () => {
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  h.pickedBytes = new Uint8Array(bytes.length);
  await expect(scoped.restoreOriginalFromUri(id, "file:///wrong-file")).rejects.toThrow(
    "IMPORT_ORIGINAL_MISMATCH",
  );
  expect(h.files.size).toBe(0);
  h.accountId = member;
  await expect(
    scoped.restoreOriginalFromUri(id, "file:///other-account"),
  ).rejects.toThrow();
  expect(h.files.size).toBe(0);
});

it("projects only readable direct Item counts and does not infer Batch support", async () => {
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect((await scoped.metadata())[0].linkedItemCount).toBe(1);
  h.snapshot!.graph.itinerary_events[0].visibility = "PRIVATE";
  expect((await scoped.metadata())[0].linkedItemCount).toBe(0);
  h.snapshot = null;
  await expect(scoped.metadata()).rejects.toThrow("DOCUMENTS_LOCAL_STATE_UNKNOWN");
});

it("keeps the original open from Document Details after one of its Item links is retired", async () => {
  h.files.set(path, bytes);
  const graph = h.snapshot!.graph;
  const other = randomUUID();
  graph.itinerary_events.push({ ...graph.itinerary_events[0], id: other });
  graph.trip_item_document_links.push({ ...graph.trip_item_document_links[0], item_id: other });
  graph.trip_item_document_links[0].active = false;

  const document = await localItemImportOriginals(trip, undefined, 4);
  expect(await document.relationships(id)).toMatchObject([{ id: other }]);
  expect(await document.metadata()).toMatchObject([{ id, linkedItemCount: 1, localAvailable: true }]);
  expect(await document.original(id)).toMatchObject({ bytes });
  const unlinkedItem = await reader();
  expect(await unlinkedItem.list()).toEqual([]);
  const otherItem = await localItemImportOriginals(trip, other, 4);
  expect(await otherItem.list()).toMatchObject([{ id }]);
});

it("starts Review qualification while retained receipts are still being read", async () => {
  const jobId = randomUUID(), batchId = randomUUID();
  h.jobs = [
    { batch: { jobId, batchId, accountId: account, context: { tripPrior: { id: trip } } } },
  ] as CaptureJobReadModel[];
  h.task.mockResolvedValue({
    localFirst: true,
    existing: {
      state: "REVIEW_READY",
      candidates: [{ candidateId: randomUUID(), documentIds: [] }],
    },
  });
  let release = () => {};
  h.pending.mockReturnValueOnce(new Promise<unknown[]>((resolve) => {
    release = () => resolve([]);
  }));
  const reader = await localItemImportOriginals(trip, undefined, 4);
  const onSuggestions = vi.fn();
  const result = reader.batchResults(jobId, batchId, [], onSuggestions);
  try {
    await vi.waitFor(() => {
      expect(h.pending).toHaveBeenCalled();
      expect(h.coreCapabilities).toHaveBeenCalledOnce();
    });
    expect(onSuggestions).toHaveBeenCalledOnce();
  } finally {
    release();
  }
  await expect(result).resolves.toMatchObject({
    state: "REVIEW_READY",
    hasSuggestions: true,
    planned: undefined,
  });
});

it("retains the first Task on an existing submission before showing document batch results", async () => {
  const jobId = randomUUID(), batchId = randomUUID();
  const job = {
    batch: { jobId, batchId, accountId: account, context: { tripPrior: { id: trip } } },
  } as CaptureJobReadModel;
  h.jobs = [job];
  const original = { state: "OUTCOME_UNKNOWN", taskId: randomUUID() };
  h.task.mockResolvedValue({ localFirst: true, existing: original });
  h.submission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST" });
  const scoped = await localItemImportOriginals(trip, undefined, 4);
  expect(await scoped.batchResults(jobId, batchId)).toMatchObject({ state: "OUTCOME_UNKNOWN" });
  expect(h.retainTask).toHaveBeenCalledExactlyOnceWith(job, original, expect.any(Function));
});

it("shows the original in the Trip directory and its Item offline, then deduplicates accepted metadata", async () => {
  const graph = h.snapshot!.graph;
  const [accepted] = graph.trip_operational_documents.splice(0);
  const [acceptedLink] = graph.trip_item_document_links.splice(0);
  h.pendingDocuments = [{
    id, title: "retained.txt", mediaType: "text/plain", sha256: digest, byteCount: bytes.length,
    originalFilename: "retained.txt", recordedAt: "2026-12-14T01:00:00.000Z",
    titleChanged: false, linkedItemCount: 1, canOpenOriginal: true,
    visibility: "PRIVATE", pendingItemIds: [item],
  }];
  const directory = await localItemImportOriginals(trip, undefined, 4);
  expect(await directory.metadata()).toEqual([]);
  h.files.set(path, bytes);
  expect(await (await reader()).metadata()).toMatchObject([{ id, localAvailable: true }]);
  expect(await directory.metadata()).toMatchObject([{ id, localAvailable: true, linkedItemCount: 1 }]);
  expect(await directory.relationships(id)).toMatchObject([{ id: item }]);
  expect(await directory.original(id)).toMatchObject({ document: { id }, bytes });

  graph.trip_operational_documents.push(accepted);
  expect(await directory.metadata()).toMatchObject([{ id, linkedItemCount: 1 }]);
  graph.trip_item_document_links.push(acceptedLink);
  h.pendingDocuments = [];
  expect(await directory.metadata()).toMatchObject([{ id, linkedItemCount: 1 }]);
  expect(await directory.relationships(id)).toMatchObject([{ id: item }]);
  expect(h.task).not.toHaveBeenCalled();
});

const cloudRead = vi.hoisted(() => vi.fn());
vi.mock("../api/tripDocumentOriginalTransport", () => ({
  createTripDocumentOriginalTransport: () => ({ read: cloudRead }),
}));
it("does not merge shared originals with matching local bytes or deliver after revocation", async () => {
  const doc = h.snapshot!.graph.trip_operational_documents[0];
  const receipt = randomUUID();
  Object.assign(doc, { owner_account_id: member, visibility:"GROUP", custody:"AUTHORIZED_COPY",
    custody_receipt_id:receipt, storage_object_key:"attachment:"+receipt,
    source_representation_id:null, content_version:1, revision:1 });
  h.files.set(path,bytes);
  cloudRead.mockReset().mockResolvedValue(bytes);
  const current=await reader();
  expect(await current.metadata()).toMatchObject([{id,localAvailable:false,canOpenOriginal:true}]);
  expect(cloudRead).not.toHaveBeenCalled();
  expect((await current.original(id))?.bytes).toEqual(bytes);
  expect(h.read).not.toHaveBeenCalled();
  expect(h.originalName).not.toHaveBeenCalled();
  cloudRead.mockImplementationOnce(async()=>{doc.visibility="PRIVATE";return bytes});
  expect(await current.original(id)).toBeNull();
  expect(await current.metadata()).toEqual([]);
  expect(h.files.get(path)).toBe(bytes);
});

it("opens a verified owner copy without overwriting a damaged Import source", async () => {
  const doc = h.snapshot!.graph.trip_operational_documents[0];
  const receipt = randomUUID();
  const damaged = new Uint8Array(bytes.length);
  h.files.set(path, damaged);
  await expect((await reader()).original(id)).rejects.toThrow("IMPORT_ORIGINAL_INTEGRITY");
  Object.assign(doc, { custody: "AUTHORIZED_COPY", custody_receipt_id: receipt,
    storage_object_key: "attachment:" + receipt, source_representation_id: null,
    content_version: 1, revision: 2 });
  cloudRead.mockReset().mockResolvedValue(bytes);
  expect((await (await reader()).original(id))?.bytes).toEqual(bytes);
  expect(cloudRead).toHaveBeenCalledOnce();
  expect(h.files.get(path)).toBe(damaged);
});
