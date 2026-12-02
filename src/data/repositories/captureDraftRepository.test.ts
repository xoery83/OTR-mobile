import { beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createCaptureStaging } from "@/features/capture/captureStaging";
import {
  readCaptureDraft,
  readCaptureDraftPreview,
  retainCaptureDraftSelection,
  saveCaptureDraft,
  adoptCaptureDraft,
  readCaptureDraftInventory,
  adoptCaptureDraftInventory,
  captureDraftInventoryCheckpoint,
} from "./captureDraftRepository";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import { advanceAccountGeneration } from "../auth/accountGeneration";

const storage = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  root: "file:///app/Documents",
  onBytes: null as ((uri: string) => void) | null,
  beforeMove: null as ((source: string, destination: string) => void) | null,
  frozen: new Set<string>(),
  published: new Set<string>(),
}));
vi.mock("../auth/guestLocalWorkspace", () => ({
  hasActiveGuestInventory: (account: string) => storage.frozen.has(account),
}));
vi.mock("../auth/guestPublicationHold", () => ({
  assertGuestPublicationNotRequested: (account: string) => {
    if (storage.published.has(account)) throw Error("GUEST_PUBLICATION_PENDING");
  },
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
      const found = new Map<string, Directory | File>();
      for (const path of storage.files.keys()) {
        if (!path.startsWith(this.uri + "/")) continue;
        const tail = path.slice(this.uri.length + 1),
          name = tail.split("/")[0];
        found.set(
          name,
          tail.includes("/") ? new Directory(this, name) : new File(this, name),
        );
      }
      return [...found.values()];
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
      storage.files.set(
        this.uri,
        typeof value === "string" ? new TextEncoder().encode(value) : value.slice(),
      );
    }
    async bytes() {
      storage.onBytes?.(this.uri);
      if (!this.exists) throw Error("missing");
      return storage.files.get(this.uri)!.slice();
    }
    bytesSync() {
      if (!this.exists) throw Error("missing");
      return storage.files.get(this.uri)!.slice();
    }
    async text() {
      return new TextDecoder().decode(await this.bytes());
    }
    textSync() {
      return new TextDecoder().decode(storage.files.get(this.uri));
    }
    copySync(next: File) {
      storage.files.set(next.uri, storage.files.get(this.uri)!.slice());
    }
    move(next: File, options: { overwrite: boolean }) {
      storage.beforeMove?.(this.uri, next.uri);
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
const owner = {
  accountId: "10000000-0000-4000-8000-000000000001",
  tripPrior: "20000000-0000-4000-8000-000000000001",
};
const other = "20000000-0000-4000-8000-000000000002";
beforeEach(() => {
  storage.files.clear();
  storage.root = "file:///app/Documents";
  storage.onBytes = null;
  storage.beforeMove = null;
  storage.frozen.clear();
  storage.published.clear();
});

async function adoption() {
  let accountId = other;
  const account = async () => accountId;
  const target = { ...owner, accountId };
  const context = await captureAccountRequestContext(owner.tripPrior, account);
  const assertSourceGuest = vi.fn(async () => {}); // Synthetic frozen-source Auth capability.
  const auth = { context, account, assertSourceGuest };
  return {
    target,
    auth,
    run: () => adoptCaptureDraft(owner, target, auth),
    switch() {
      accountId = randomUUID();
      advanceAccountGeneration();
    },
  };
}

async function inventoryAdoption() {
  const a = await adoption();
  const source = {
    accountId: owner.accountId,
    generation: a.auth.context.generation,
    assertCurrent: a.auth.assertSourceGuest,
  };
  const proof = await readCaptureDraftInventory(source);
  const pinned = captureDraftInventoryCheckpoint(proof).canonicalText;
  const auth = {
    ...a.auth,
    binding: {
      sourceGuestLocalId: owner.accountId,
      targetAccountId: a.target.accountId,
      adoptionId: randomUUID(),
    },
    assertSourceAuthorized: vi.fn(async (value: typeof proof) => {
      if (captureDraftInventoryCheckpoint(value).canonicalText !== pinned)
        throw Error("PARTITION_CHANGED");
    }),
    assertTripReadable: vi.fn(async () => {}),
  };
  return {
    ...a,
    source,
    proof,
    auth,
    restore: () => adoptCaptureDraftInventory(proof, auth),
  };
}

it("restores all frozen composer slots into the normal target editor after cold relocation, without submitting", async () => {
  await draft();
  saveCaptureDraft(
    { ...owner, tripPrior: null },
    { editorText: "Unassigned note", items: [], selecting: false, error: null },
  );
  const a = await inventoryAdoption();
  const sourceBefore = [...storage.files].filter(([path]) =>
    path.includes(owner.accountId),
  );
  expect(a.proof.uncovered).toEqual([]);
  const result = await a.restore();
  expect(result.drafts).toHaveLength(2);
  expect(JSON.parse(result.readback.canonicalText)).toMatchObject({ accountId: a.target.accountId });
  expect(result.readback.sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(a.auth.assertSourceAuthorized).toHaveBeenCalledTimes(2);
  for (const [path, bytes] of [...storage.files]) {
    storage.files.delete(path);
    storage.files.set(path.replace(storage.root, "file:///cold/Documents"), bytes);
  }
  storage.root = "file:///cold/Documents";
  const saved = (await readCaptureDraft(a.target))!;
  const picker = vi.fn(async () => []);
  const editor = createCaptureStaging(picker, () => true, a.target);
  expect(editor.restore(saved)).toBe(true);
  expect(editor.getDraftSnapshot().editorText).toBe("Additional note");
  expect(editor.getDraftSnapshot().items.map((item) => item.stagingId)).toEqual(
    saved.items.map((item) => item.stagingId),
  );
  expect(await readCaptureDraftPreview(a.target.accountId, saved.items[0])).toEqual({
    text: "Original travel text",
  });
  expect((await readCaptureDraft({ ...a.target, tripPrior: null }))?.editorText).toBe(
    "Unassigned note",
  );
  expect(picker).not.toHaveBeenCalled();
  for (const [path, bytes] of sourceBefore)
    expect(
      storage.files.get(path.replace("file:///app/Documents", storage.root)),
    ).toEqual(bytes);
});

it("inventories valid orphan originals and copies them without treating pending or unknown files as covered", async () => {
  const { selection } = await draft();
  saveCaptureDraft(owner, {
    editorText: "Keep original privately",
    items: [],
    selecting: false,
    error: null,
  });
  const a = await inventoryAdoption();
  expect(a.proof.files.some((file) => file.store === "import-originals")).toBe(true);
  await a.restore();
  expect(
    storage.files.has(
      selection.temporaryUri!.replace(owner.accountId, a.target.accountId),
    ),
  ).toBe(true);
  storage.files.set(
    `${storage.root}/import-drafts/${owner.accountId}/.pending-not-committed`,
    new Uint8Array([1]),
  );
  const changed = await readCaptureDraftInventory(a.source);
  expect(changed.uncovered).toContain("import-drafts/.pending-not-committed");
  await expect(adoptCaptureDraftInventory(changed, a.auth)).rejects.toThrow(
    "ADOPTION_SCOPE",
  );
});

it("requires original publication and frozen source pins before target restore", async () => {
  await draft();
  const a = await inventoryAdoption();
  a.auth.assertSourceAuthorized.mockRejectedValueOnce(Error("PUBLICATION_UNVERIFIED"));
  await expect(a.restore()).rejects.toThrow("PUBLICATION_UNVERIFIED");
  expect(
    [...storage.files.keys()].some((path) =>
      path.includes(`/import-drafts/${a.target.accountId}/`),
    ),
  ).toBe(false);
  saveCaptureDraft(owner, {
    editorText: "New Guest edit",
    items: [],
    selecting: false,
    error: null,
  });
  await expect(a.restore()).rejects.toThrow("SOURCE_CHANGED");
});

it("retains unrecognized draft metadata as uncovered instead of silently adopting a lossy record", async () => {
  await draft();
  const a = await inventoryAdoption();
  const path = [...storage.files.keys()].find(path => path.includes(owner.accountId) && path.endsWith(".json"))!;
  const raw = JSON.parse(new TextDecoder().decode(storage.files.get(path)!));
  storage.files.set(path, new TextEncoder().encode(JSON.stringify({ ...raw, futureField: "keep me" })));
  const proof = await readCaptureDraftInventory(a.source);
  expect(proof.uncovered).toContain(`import-drafts/${owner.tripPrior}.json`);
  await expect(adoptCaptureDraftInventory(proof, a.auth)).rejects.toThrow("ADOPTION_SCOPE");
  expect(JSON.parse(new TextDecoder().decode(storage.files.get(path)!)).futureField).toBe("keep me");
});

it("refuses a late target edit during final publication readback without overwriting it", async () => {
  await draft(); const a = await inventoryAdoption();
  a.auth.assertSourceAuthorized.mockImplementationOnce(async () => {});
  a.auth.assertSourceAuthorized.mockImplementationOnce(async () => {
    saveCaptureDraft(a.target, { editorText: "Keep target edit", items: [], selecting: false, error: null });
  });
  await expect(a.restore()).rejects.toThrow("RESTORE_UNCONFIRMED");
  expect((await readCaptureDraft(a.target))?.editorText).toBe("Keep target edit");
  expect((await readCaptureDraft(owner))?.editorText).toBe("Additional note");
});

it("pins actual destination bytes and rejects invalid UTF-8 instead of hashing replacement text", async () => {
  await draft();
  saveCaptureDraft(owner, { editorText: "Original \ufffd", items: [], selecting: false, error: null });
  const a = await inventoryAdoption();
  a.auth.assertSourceAuthorized.mockImplementationOnce(async () => {});
  a.auth.assertSourceAuthorized.mockImplementationOnce(async () => {
    const path = [...storage.files.keys()].find(path => path.includes(`/import-drafts/${a.target.accountId}/`) && path.endsWith(".json"))!;
    const bytes = storage.files.get(path)!;
    const offset = bytes.findIndex((byte, i) => byte === 0xef && bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd);
    expect(offset).toBeGreaterThan(0);
    storage.files.set(path, new Uint8Array([...bytes.slice(0, offset), 0xff, ...bytes.slice(offset + 3)]));
  });
  await expect(a.restore()).rejects.toThrow("RESTORE_UNCONFIRMED");
});

it("fences the normal composer persistence and in-flight picker while Guest files are frozen or published", async () => {
  const { selection, staging } = await draft();
  const before = new Map(storage.files);
  storage.frozen.add(owner.accountId);
  expect(() => saveCaptureDraft(owner, staging.getDraftSnapshot())).toThrow(
    "GUEST_INVENTORY_FROZEN",
  );
  await expect(retainCaptureDraftSelection(owner.accountId, selection)).rejects.toThrow(
    "GUEST_INVENTORY_FROZEN",
  );
  expect(storage.files).toEqual(before);
  storage.frozen.clear();
  storage.published.add(owner.accountId);
  expect(() => saveCaptureDraft(owner, staging.getDraftSnapshot())).toThrow(
    "GUEST_PUBLICATION_PENDING",
  );
  storage.published.clear();
  storage.onBytes = () => {
    storage.frozen.add(owner.accountId);
  };
  await expect(retainCaptureDraftSelection(owner.accountId, selection)).rejects.toThrow(
    "GUEST_INVENTORY_FROZEN",
  );
  expect(storage.files).toEqual(before);
});

it("adopts the existing draft and original store without new formats, changed staging IDs or source deletion", async () => {
  const { selection } = await draft(), a = await adoption();
  const before = [...storage.files].filter(([path]) => path.includes(owner.accountId)).map(([path, bytes]) => [path, [...bytes]]);
  const restored = (await a.run())!;
  expect(restored.editorText).toBe("Additional note"); expect(restored.items[0].stagingId).toBe(1);
  expect(restored.items[0]).toMatchObject({ draftOriginal: selection.draftOriginal, availability: "unverified" });
  expect(await readCaptureDraftPreview(a.target.accountId, restored.items[0])).toEqual({ text: "Original travel text" });
  expect([...storage.files].filter(([path]) => path.includes(owner.accountId)).map(([path, bytes]) => [path, [...bytes]])).toEqual(before);
  const exact = new Map(storage.files); await a.run(); expect(storage.files).toEqual(exact);
  expect((await readCaptureDraft(owner))?.items[0].stagingId).toBe(restored.items[0].stagingId);
});

it.each(["optional-file-metadata", "clipboard-placeholder"])("keeps raw schema1 metadata instead of treating the UI projection as the source: %s", async kind => {
  const { staging, selection } = await draft(), a = await adoption();
  if (kind === "clipboard-placeholder") {
    staging.stagePastedImages([{ token: "temporary-only", uri: "file:///paste/old.png", byteSize: 5,
      mimeType: "image/png", source: "clipboard", representation: "item-provider" }], () => {});
    saveCaptureDraft(owner, staging.getDraftSnapshot());
  }
  const path = [...storage.files.keys()].find(p => p.includes(owner.accountId) && p.endsWith(".json"))!;
  const raw = JSON.parse(new TextDecoder().decode(storage.files.get(path)!));
  if (kind === "optional-file-metadata") { delete raw.items[0].name; delete raw.items[0].typeHint; }
  else raw.items.find((i: { source: string }) => i.source === "clipboard").name = " Original clipboard name ";
  storage.files.set(path, new TextEncoder().encode(JSON.stringify(raw)));
  const sourceBytes = storage.files.get(path)!.slice();
  const restored = (await a.run())!;
  const targetPath = [...storage.files.keys()].find(p => p.includes(a.target.accountId) && p.endsWith(".json"))!;
  expect(JSON.parse(new TextDecoder().decode(storage.files.get(targetPath)!))).toEqual({ ...raw, owner: a.target });
  expect(storage.files.get(path)).toEqual(sourceBytes);
  if (kind === "optional-file-metadata") expect(restored.items[0]).toMatchObject({ draftOriginal: selection.draftOriginal });
  else expect(restored.items.find(i => i.source === "clipboard")).toMatchObject({ availability: "unavailable", token: "", temporaryUri: "" });
  const exact = new Map(storage.files); await a.run(); expect(storage.files).toEqual(exact);
});

it("retries a local draft-save interruption using the same original hashes and existing storage", async () => {
  await draft(); const a = await adoption(); let fail = true;
  storage.beforeMove = (_source, target) => { if (fail && target.includes(a.target.accountId) && target.endsWith(".json")) {
    fail = false; throw Error("INTERRUPTED_DRAFT_SAVE");
  } };
  await expect(a.run()).rejects.toThrow("INTERRUPTED_DRAFT_SAVE");
  expect(await readCaptureDraft(a.target)).toBeNull();
  expect((await readCaptureDraft(owner))?.editorText).toBe("Additional note");
  expect((await a.run())?.items).toHaveLength(1);
  const retained = [...storage.files.keys()].filter(path => path.includes(`import-originals/${a.target.accountId}/`));
  expect(retained).toHaveLength(1);
});

it("does not install a magic-input record rejected by the existing normal reader", async () => {
  await draft(); const a = await adoption();
  const path = [...storage.files.keys()].find(p => p.includes(owner.accountId) && p.endsWith(".json"))!;
  const raw = JSON.parse(new TextDecoder().decode(storage.files.get(path)!));
  raw.items = [{ stagingId: 1, source: "magic_input" }]; // Missing required text, despite generic item shape.
  storage.files.set(path, new TextEncoder().encode(JSON.stringify(raw)));
  await expect(a.run()).rejects.toThrow("CAPTURE_DRAFT_INVALID");
  expect(await readCaptureDraft(a.target)).toBeNull();
  expect([...storage.files.keys()].some(p => p.includes(a.target.accountId))).toBe(false);
});

it.each(["source", "target"])("does not overwrite %s edited during the copy", async edit => {
  const { staging } = await draft(), a = await adoption(); let changed = false;
  storage.onBytes = path => {
    if (changed || !path.includes(`import-originals/${owner.accountId}/`)) return;
    changed = true; staging.setEditorText("Newer user draft");
    saveCaptureDraft(edit === "source" ? owner : a.target, staging.getDraftSnapshot());
  };
  await expect(a.run()).rejects.toThrow(edit === "source" ? "SOURCE_CHANGED" : "TARGET_CONFLICT");
  expect((await readCaptureDraft(edit === "source" ? owner : a.target))?.editorText).toBe("Newer user draft");
  expect((await readCaptureDraft(edit === "source" ? a.target : owner))?.editorText ?? "Additional note").toBe("Additional note");
});

it("keeps a conflicting target fallback and refuses a wrong target/Trip scope", async () => {
  const { staging } = await draft(), a = await adoption();
  staging.setEditorText("Target private draft"); saveCaptureDraft(a.target, staging.getDraftSnapshot());
  staging.setEditorText("Latest target"); saveCaptureDraft(a.target, staging.getDraftSnapshot());
  const path = [...storage.files.keys()].find(p => p.includes(a.target.accountId) && p.endsWith(".json"))!;
  storage.files.set(path, new TextEncoder().encode("{interrupted"));
  await expect(a.run()).rejects.toThrow("TARGET_CONFLICT");
  expect((await readCaptureDraft(a.target))?.editorText).toBe("Target private draft");
  await expect(adoptCaptureDraft(owner, { ...a.target, accountId: randomUUID() }, a.auth)).rejects.toThrow("ADOPTION_SCOPE");
  await expect(adoptCaptureDraft(owner, { ...a.target, tripPrior: randomUUID() }, a.auth)).rejects.toThrow("ADOPTION_SCOPE");
});

it("fences Account changes, missing originals and revoked source ownership before installing any target draft", async () => {
  const { selection } = await draft(), a = await adoption(); let changed = false;
  storage.onBytes = path => { if (!changed && path.includes(`import-originals/${owner.accountId}/`)) { changed = true; a.switch(); } };
  await expect(a.run()).rejects.toThrow(); expect(await readCaptureDraft(a.target)).toBeNull();
  storage.onBytes = null; const b = await adoption(); storage.files.delete(selection.temporaryUri!);
  await expect(b.run()).rejects.toThrow("FILE_UNAVAILABLE"); expect(await readCaptureDraft(b.target)).toBeNull();
  b.auth.assertSourceGuest.mockRejectedValueOnce(Error("SOURCE_NOT_GUEST"));
  await expect(b.run()).rejects.toThrow("SOURCE_NOT_GUEST");
  expect((await readCaptureDraft(owner))?.items[0]).toMatchObject({ availability: "unavailable" });
});
async function draft() {
  storage.files.set(
    "file:///picker/test.txt",
    new TextEncoder().encode("Original travel text"),
  );
  const selection = await retainCaptureDraftSelection(owner.accountId, {
    source: "files",
    temporaryUri: "file:///picker/test.txt",
    name: "test.txt",
    typeHint: "text/plain",
  });
  const staging = createCaptureStaging(
    async () => [selection],
    () => true,
    owner,
  );
  await staging.pick("files");
  staging.setEditorText("Additional note");
  saveCaptureDraft(owner, staging.getDraftSnapshot());
  return { staging, selection };
}
it("restores a mixed draft after process/container replacement without storing picker URIs", async () => {
  const { selection } = await draft();
  const json = [...storage.files.entries()].find(([path]) => path.endsWith(".json"))!;
  expect(new TextDecoder().decode(json[1])).not.toContain("file://");
  for (const [key, value] of [...storage.files])
    if (key.startsWith(storage.root)) {
      storage.files.delete(key);
      storage.files.set(
        key.replace(storage.root, "file:///replacement/Documents"),
        value,
      );
    }
  storage.root = "file:///replacement/Documents";
  const saved = (await readCaptureDraft(owner))!;
  expect(saved.editorText).toBe("Additional note");
  expect(saved.items[0]).toMatchObject({
    draftOriginal: selection.draftOriginal,
    availability: "unverified",
  });
  const fresh = createCaptureStaging(
    async () => [],
    () => true,
    owner,
  );
  expect(fresh.restore(saved)).toBe(true);
  expect(fresh.prepareSubmit()).toHaveLength(2);
  expect(await readCaptureDraftPreview(owner.accountId, saved.items[0])).toEqual({
    text: "Original travel text",
  });
});
it("opens draft metadata without attachment bytes, but rejects a same-size change on preview", async () => {
  const { selection } = await draft();
  const original = selection.temporaryUri!;
  const initial = storage.files.get(original)!;
  const changed = initial.slice();
  changed[0] ^= 1;
  storage.files.set(original, changed);
  const reads: string[] = [];
  storage.onBytes = (uri) => reads.push(uri);

  const saved = await readCaptureDraft(owner, { verifyOriginals: false });
  expect(saved?.editorText).toBe("Additional note");
  expect(saved?.items[0]).toMatchObject({ availability: "unverified", temporaryUri: original });
  expect(reads).not.toContain(original);
  await expect(readCaptureDraftPreview(owner.accountId, saved!.items[0]))
    .rejects.toThrow("IMPORT_ORIGINAL_INTEGRITY");
  expect(reads).toContain(original);
  expect((await readCaptureDraft(owner))?.items[0]).toMatchObject({ availability: "unavailable" });
});
it("keeps Account and Trip namespaces isolated and rejects a forged record owner", async () => {
  await draft();
  expect(await readCaptureDraft({ ...owner, tripPrior: other })).toBeNull();
  expect(await readCaptureDraft({ ...owner, accountId: other })).toBeNull();
  const [path, bytes] = [...storage.files.entries()].find(([path]) =>
    path.endsWith(".json"),
  )!;
  const value = JSON.parse(new TextDecoder().decode(bytes));
  value.owner.accountId = other;
  storage.files.set(path, new TextEncoder().encode(JSON.stringify(value)));
  await expect(readCaptureDraft(owner)).rejects.toThrow("CAPTURE_DRAFT_OWNER_MISMATCH");
});
it("keeps missing or changed files visible as unavailable instead of trusting an old URI", async () => {
  const { selection } = await draft();
  storage.files.set(selection.temporaryUri!, new Uint8Array([1, 2]));
  const saved = (await readCaptureDraft(owner))!;
  expect(saved.items[0]).toMatchObject({
    temporaryUri: null,
    availability: "unavailable",
  });
  await expect(
    readCaptureDraftPreview(owner.accountId, saved.items[0]),
  ).rejects.toThrow();
});
it("Clear All persists an empty draft without removing originals or affecting another Trip", async () => {
  const { staging, selection } = await draft();
  saveCaptureDraft({ ...owner, tripPrior: other }, staging.getDraftSnapshot());
  staging.clearAllConfirmed();
  saveCaptureDraft(owner, staging.getDraftSnapshot());
  expect((await readCaptureDraft(owner))?.items).toEqual([]);
  expect((await readCaptureDraft({ ...owner, tripPrior: other }))?.items).toHaveLength(1);
  expect(storage.files.has(selection.temporaryUri!)).toBe(true);
  storage.files.delete(
    [...storage.files.keys()].find((key) => key.endsWith(`${owner.tripPrior}.json`))!,
  );
  expect((await readCaptureDraft(owner))?.items).toEqual([]);
});
it("Close hides the UI without replacing the persisted draft with its hidden empty projection", async () => {
  const { staging } = await draft();
  const stop = staging.subscribe(() => {
    if (staging.isVisible()) saveCaptureDraft(owner, staging.getDraftSnapshot());
  });
  staging.hide();
  expect(staging.getDraftSnapshot().items).toHaveLength(0);
  expect((await readCaptureDraft(owner))?.items).toHaveLength(1);
  expect(staging.resume(owner, () => true)).toBe(true);
  expect(staging.getDraftSnapshot().editorText).toBe("Additional note");
  stop();
});
it("never serializes a clipboard token or restores it as an executable native capability", async () => {
  const staging = createCaptureStaging(
    async () => [],
    () => true,
    owner,
  );
  staging.stagePastedImages(
    [
      {
        token: "session-only-secret",
        uri: "file:///paste/a.png",
        byteSize: 5,
        mimeType: "image/png",
        source: "clipboard",
        representation: "item-provider",
      },
    ],
    () => {},
  );
  saveCaptureDraft(owner, staging.getDraftSnapshot());
  const json = [...storage.files.entries()].find(([path]) => path.endsWith(".json"))![1];
  expect(new TextDecoder().decode(json)).not.toContain("session-only-secret");
  expect((await readCaptureDraft(owner))?.items[0]).toMatchObject({
    source: "clipboard",
    availability: "unavailable",
    token: "",
    temporaryUri: "",
  });
});
it("recovers the previous valid roster if the process stops during Expo replacement", async () => {
  const { staging } = await draft();
  staging.setEditorText("Newer note");
  saveCaptureDraft(owner, staging.getDraftSnapshot());
  const path = [...storage.files.keys()].find((key) => key.endsWith(".json"))!;
  storage.files.delete(path);
  expect((await readCaptureDraft(owner))?.editorText).toBe("Additional note");
  storage.files.set(path, new TextEncoder().encode("{incomplete"));
  expect((await readCaptureDraft(owner))?.items).toHaveLength(1);
});
it("restores five legal text inputs whose combined roster exceeds three MiB", async () => {
  const items = Array.from({ length: 5 }, (_, i) => ({
    source: "magic_input" as const,
    stagingId: i + 1,
    text: `${i}:` + "a".repeat(800_000),
  }));
  saveCaptureDraft(owner, { items, editorText: "", selecting: false, error: null });
  expect((await readCaptureDraft(owner))?.items).toEqual(items);
});
