import { beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { CaptureJobReadModel } from "../../domain/capture/captureSubmission";
import {
  readImportSubmission,
  retainImportSubmission,
  retainImportTaskObservation,
  updateImportSubmission,
  createScopedImportSubmissionReader,
} from "./importSubmissionRepository";
const auth = vi.hoisted(() => ({ account: "10000000-0000-4000-8000-000000000001" }));
vi.mock("../auth/authRepository", () => ({
  requireAdoptedUserId: async () => auth.account,
}));
const storage = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  root: "file:///app/Documents",
  unreadable: new Set<string>(),
  onRead: undefined as (() => void) | undefined,
  failNextWrite: false,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => randomUUID() }));
vi.mock("expo-file-system", () => {
  class Directory {
    uri: string;
    constructor(...parts: (string | Directory)[]) {
      this.uri = parts
        .map((part) => (typeof part === "string" ? part.replace(/\/$/, "") : part.uri))
        .join("/");
    }
    create() {}
    get name() {
      return this.uri.split("/").at(-1)!;
    }
    list(): (Directory | File)[] {
      if (storage.unreadable.has(this.uri)) throw Error("FIXTURE_ACCESS_DENIED");
      const children = new Map<string, Directory | File>();
      for (const path of storage.files.keys()) {
        if (!path.startsWith(this.uri + "/")) continue;
        const relative = path.slice(this.uri.length + 1);
        const name = relative.split("/")[0];
        children.set(
          name,
          relative.includes("/") ? new Directory(this, name) : new File(this, name),
        );
      }
      return [...children.values()];
    }
  }
  class File {
    uri: string;
    constructor(...parts: (string | Directory)[]) {
      this.uri = parts
        .map((part) => (typeof part === "string" ? part : part.uri))
        .join("/");
    }
    get exists() {
      return storage.files.has(this.uri);
    }
    get name() {
      return this.uri.split("/").at(-1)!;
    }
    get size() {
      return storage.files.get(this.uri)?.length ?? 0;
    }
    create() {
      storage.files.set(this.uri, new Uint8Array());
    }
    write(value: string | Uint8Array) {
      if (storage.failNextWrite) {
        storage.failNextWrite = false;
        throw Error("FIXTURE_DISK_WRITE");
      }
      storage.files.set(
        this.uri,
        typeof value === "string" ? new TextEncoder().encode(value) : value.slice(),
      );
    }
    async bytes() {
      if (!this.exists) throw Error("missing");
      return storage.files.get(this.uri)!.slice();
    }
    async text() {
      return new TextDecoder().decode(await this.bytes());
    }
    textSync() {
      storage.onRead?.();
      return new TextDecoder().decode(storage.files.get(this.uri));
    }
    copySync(next: File) {
      storage.files.set(next.uri, storage.files.get(this.uri)!.slice());
    }
    move(next: File, options: { overwrite: boolean }) {
      if (next.exists && !options.overwrite) throw Error("exists");
      storage.files.set(next.uri, storage.files.get(this.uri)!);
      storage.files.delete(this.uri);
      this.uri = next.uri;
    }
    moveSync(next: File, options: { overwrite: boolean }) {
      this.move(next, options);
    }
    delete() {
      storage.files.delete(this.uri);
    }
  }
  return {
    File,
    Directory,
    Paths: {
      get document() {
        return storage.root;
      },
    },
  };
});
const model = () =>
  ({
    batch: {
      accountId: auth.account,
      batchId: randomUUID(),
      context: { tripPrior: { id: randomUUID() } },
    },
  }) as unknown as CaptureJobReadModel;
beforeEach(() => {
  storage.files.clear();
  storage.unreadable.clear();
  storage.onRead = undefined;
  storage.failNextWrite = false;
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
});

function scopedFixture() {
  const owner = {
    accountId: randomUUID(),
    generation: 17,
    assertCurrent: vi.fn(async () => {}),
  };
  const scope = { tripId: randomUUID(), batchId: randomUUID() };
  const record = {
    version: 2,
    accountId: owner.accountId,
    ...scope,
    confirmBeforeSave: true,
    confirmed: false,
    resolutions: {},
  };
  const path = `${storage.root}/import-submissions/${owner.accountId}/${scope.batchId}`;
  const put = (suffix: string, value: unknown = record) =>
    storage.files.set(
      `${path}.${suffix}`,
      new TextEncoder().encode(JSON.stringify(value)),
    );
  return {
    owner,
    scope,
    record,
    path,
    put,
    reader: createScopedImportSubmissionReader(owner),
  };
}

it("reads frozen Guest or provisional target intent without changing installed Account", async () => {
  const f = scopedFixture();
  f.put("json");
  expect(f.owner.accountId).not.toBe(auth.account);
  expect(await f.reader.read(f.scope)).toEqual(f.record);
  expect(f.owner.assertCurrent).toHaveBeenCalledTimes(2);
  expect(storage.files.size).toBe(1);
});

it("returns null only for enumerated absence, and never for unreadable storage", async () => {
  const f = scopedFixture();
  expect(await f.reader.read(f.scope)).toBeNull();
  f.put("json");
  storage.unreadable.add(`${storage.root}/import-submissions/${f.owner.accountId}`);
  await expect(f.reader.read(f.scope)).rejects.toThrow("ACCESS_DENIED");
});

it("reuses previous intent fallback but rejects corrupt-only and mismatched scope", async () => {
  const f = scopedFixture();
  f.put("previous");
  f.put("json", {});
  expect(await f.reader.read(f.scope)).toEqual(f.record);
  storage.files.delete(`${f.path}.previous`);
  await expect(f.reader.read(f.scope)).rejects.toThrow("CORRUPT");
  for (const field of ["accountId", "tripId", "batchId"] as const) {
    f.put("json", { ...f.record, [field]: randomUUID() });
    await expect(f.reader.read(f.scope)).rejects.toThrow("SCOPE");
  }
});

it("fences a lost freeze, generation change and late Account switch", async () => {
  const f = scopedFixture();
  f.put("json");
  f.owner.assertCurrent.mockRejectedValueOnce(Error("FREEZE_LOST"));
  await expect(f.reader.read(f.scope)).rejects.toThrow("FREEZE_LOST");
  storage.onRead = () => {
    f.owner.generation++;
  };
  await expect(f.reader.read(f.scope)).rejects.toThrow("SCOPE");
  const target = scopedFixture();
  target.put("json");
  storage.onRead = () => {
    target.owner.assertCurrent.mockRejectedValueOnce(Error("ACCOUNT_CHANGED"));
  };
  await expect(target.reader.read(target.scope)).rejects.toThrow("ACCOUNT_CHANGED");
});

it("inventories orphan intents and all replacement variants without SQLite batch hints", async () => {
  const f = scopedFixture();
  f.put("json");
  f.put("previous");
  f.put("pending");
  const orphanId = randomUUID();
  storage.files.set(
    `${storage.root}/import-submissions/${f.owner.accountId}/${orphanId}.json`,
    new TextEncoder().encode(JSON.stringify({ ...f.record, batchId: orphanId })),
  );
  const other = scopedFixture();
  other.put("json");
  const entries = await f.reader.inventory();
  expect(entries).toHaveLength(4);
  expect(entries.map((entry) => entry.batchId)).toContain(orphanId);
  expect(entries.map((entry) => entry.variant).sort()).toEqual([
    "json",
    "json",
    "pending",
    "previous",
  ]);
  expect(entries.every((entry) => entry.record.accountId === f.owner.accountId)).toBe(
    true,
  );
});

it("keeps pending-only evidence visible even when normal committed intent is absent", async () => {
  const f = scopedFixture();
  f.put("pending");
  expect(await f.reader.read(f.scope)).toBeNull();
  expect(await f.reader.inventory()).toEqual([
    { batchId: f.scope.batchId, variant: "pending", record: f.record },
  ]);
});

it("refuses malformed or unknown inventory variants instead of reporting empty", async () => {
  const f = scopedFixture();
  f.put("pending", {});
  await expect(f.reader.inventory()).rejects.toThrow();
  storage.files.clear();
  f.put("unexpected");
  await expect(f.reader.inventory()).rejects.toThrow("CORRUPT");
});
it("historical Activity has no Submit authority; dev retains one batch confirmation across reopen", async () => {
  const m = model();
  expect(await readImportSubmission(m)).toBeNull();
  expect(await retainImportSubmission(m)).toMatchObject({
    version: 2,
    confirmBeforeSave: true,
    confirmed: false,
  });
  await updateImportSubmission(m, (p) => ({ ...p, confirmed: true }));
  expect(await readImportSubmission(structuredClone(m))).toMatchObject({
    confirmed: true,
  });
  expect(await retainImportSubmission(m)).toMatchObject({ confirmed: true });
  await expect(updateImportSubmission(m, (p) => ({ ...p, version: 1 }))).rejects.toThrow(
    "SCOPE",
  );
  await expect(
    updateImportSubmission(m, (p) => ({ ...p, confirmed: false })),
  ).rejects.toThrow("SCOPE");
});
it("keeps a failed first write unpublished and lets the same Batch retain intent on retry", async () => {
  const m = model();
  storage.failNextWrite = true;
  await expect(retainImportSubmission(m)).rejects.toThrow("FIXTURE_DISK_WRITE");
  expect(await readImportSubmission(m)).toBeNull();
  expect(storage.files.size).toBe(0);
  const [first, second] = await Promise.all([
    retainImportSubmission(m),
    retainImportSubmission(structuredClone(m)),
  ]);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ batchId: m.batch.batchId, confirmed: false });
  expect(await readImportSubmission(m)).toEqual(first);
  expect(storage.files.size).toBe(1);
});

it("production Submit is sufficient; reading another batch never grants intent", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "production");
  const m = model();
  expect(await retainImportSubmission(m)).toMatchObject({
    confirmBeforeSave: false,
    confirmed: true,
  });
  expect(await readImportSubmission(model())).toBeNull();
});
it("account/Trip scope cannot reuse submission or resolution", async () => {
  const m = model();
  await retainImportSubmission(m);
  await expect(
    readImportSubmission({ ...m, batch: { ...m.batch, accountId: randomUUID() } }),
  ).rejects.toThrow("SCOPE");
  await expect(
    readImportSubmission({
      ...m,
      assignedTripId: null,
      batch: {
        ...m.batch,
        context: { ...m.batch.context, tripPrior: { id: randomUUID() } },
      },
    } as CaptureJobReadModel),
  ).rejects.toThrow("SCOPE");
});
it("serialized decisions cannot erase an earlier saved resolution", async () => {
  const m = model();
  await retainImportSubmission(m);
  const a = randomUUID(),
    b = randomUUID();
  const resolution = (id: string) => ({
    candidate: {
      candidateId: id,
      kind: "P1" as const,
      subtype: "ACTIVITY",
      fields: { title: "Synthetic" },
      documentIds: [randomUUID()],
    },
    decision: { action: "NEW" as const },
  });
  await Promise.all(
    [a, b].map((id) =>
      updateImportSubmission(m, (p) => ({
        ...p,
        resolutions: { ...p.resolutions, [id]: resolution(id) },
      })),
    ),
  );
  expect(Object.keys((await readImportSubmission(m))!.resolutions)).toHaveLength(2);
});

it("UX-C2 authored completion survives reopen in the original scoped decision record", async () => {
  const m = model(),
    id = randomUUID();
  await retainImportSubmission(m);
  await updateImportSubmission(m, (prior) => ({
    ...prior,
    resolutions: {
      [id]: {
        candidate: {
          candidateId: id,
          kind: "P1",
          subtype: "ACTIVITY",
          fields: { title: "Museum", "schedule.start.local_date": "2026-12-18" },
          documentIds: [randomUUID()],
        },
        decision: { action: "NEW" },
        manual: true,
      },
    },
  }));
  const restored = await readImportSubmission(structuredClone(m));
  expect(restored?.resolutions[id]).toMatchObject({
    manual: true,
    candidate: { candidateId: id, fields: { "schedule.start.local_date": "2026-12-18" } },
  });
  expect(restored?.confirmed).toBe(false);
});

it("does not persist a confirmation after losing its original Account generation", async () => {
  const { advanceAccountGeneration } = await import("../auth/accountGeneration");
  const fixture = model();
  await retainImportSubmission(fixture);
  const before = Array.from(storage.files);
  storage.onRead = () => {
    storage.onRead = undefined;
    advanceAccountGeneration();
    advanceAccountGeneration();
  };
  await expect(updateImportSubmission(fixture, (prior) => ({ ...prior, confirmed: true }))).rejects.toThrow();
  expect(Array.from(storage.files)).toEqual(before);
});


it("retains a fresh first-path pin across reopen and never adds it to an old submission", async () => {
  const fresh = model(), historical = model();
  await retainImportSubmission(fresh, "LOCAL_FIRST");
  await retainImportSubmission(historical);
  await expect(retainImportSubmission(historical, "LOCAL_FIRST")).resolves.not.toHaveProperty("analysisOwner");
  await expect(readImportSubmission(structuredClone(fresh))).resolves.toMatchObject({ analysisOwner: "LOCAL_FIRST" });
  await expect(readImportSubmission(structuredClone(historical))).resolves.not.toHaveProperty("analysisOwner");
  await expect(updateImportSubmission(fresh, (prior) => ({ ...prior, analysisOwner: undefined })))
    .rejects.toThrow("SCOPE");
  await expect(updateImportSubmission(historical, (prior) => ({ ...prior, analysisOwner: "LOCAL_FIRST" })))
    .rejects.toThrow("SCOPE");
});

it("keeps the original V3 Task and monotonic result across reopening and edits", async () => {
  const m = model();
  const taskId = randomUUID();
  const processing = { taskId, state: "PROCESSING" } as const;
  const unknown = { taskId, state: "OUTCOME_UNKNOWN" } as const;
  const published = { taskId, state: "REVIEW_READY", candidates: [] } as const;
  const current = () => {};
  await expect(retainImportTaskObservation(m, processing, current)).rejects.toThrow("MISSING");
  await retainImportSubmission(m, "LOCAL_FIRST");
  await retainImportTaskObservation(m, processing, current);
  await retainImportTaskObservation(structuredClone(m), unknown, current);
  await expect(readImportSubmission(structuredClone(m))).resolves.toMatchObject({ analysisTask: unknown });
  await expect(retainImportTaskObservation(m, { ...unknown, taskId: randomUUID() }, current))
    .rejects.toThrow("TASK_MISMATCH");
  await expect(retainImportTaskObservation(m, processing, current)).rejects.toThrow("TASK_MISMATCH");
  await expect(updateImportSubmission(m, prior => ({ ...prior, analysisTask: undefined })))
    .rejects.toThrow("SCOPE");
  await retainImportTaskObservation(m, { ...published, candidates: [] }, current);
  await expect(retainImportTaskObservation(m, unknown, current)).rejects.toThrow("TASK_MISMATCH");
  await expect(readImportSubmission(structuredClone(m))).resolves.toMatchObject({
    analysisTask: { taskId, state: "REVIEW_READY" },
  });
});
