import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { fixture, sha256, now } from "./__fixtures__/captureBatchAssessment";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import {
  createImportDocumentsRepository,
  createImportDocumentsLocalWriter,
} from "./importDocumentsRepository";
import { createPersonalDocumentRepository } from "./personalDocumentRepository";
import { createPersonalDocumentTransport } from "../api/personalDocumentTransport";
import { createTripDocumentOriginalTransport } from "../api/tripDocumentOriginalTransport";
import { reconcileDocumentCache } from "./documentCache";

vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../auth/sessionAccessToken", () => ({ sessionAccessToken: vi.fn() }));
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const version = "a".repeat(64);
const bytes = new TextEncoder().encode("%PDF-synthetic");
async function setup() {
  const f = fixture(true, 98);
  const scope = await captureAccountRequestContext("", f.getAccount);
  const doc = {
    documentId: randomUUID(),
    title: "synthetic.pdf",
    mediaType: "application/pdf" as const,
    createdAt: now(),
    byteSize: bytes.length,
    contentVersion: 1,
    revision: 1,
    receiptId: randomUUID(),
    sha256: await sha256(bytes),
  };
  const page = (
    documents: (typeof doc)[],
    after: string | null = null,
    epoch = version,
  ) => Response.json({ version: epoch, documents, after }, { headers });
  const payload = () =>
    new Response(bytes, {
      headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.length),
        "X-OTR-Content-Version": "1",
        ETag: '"' + doc.sha256 + '"',
      },
    });
  const replies: Response[] = [];
  const get = vi.fn(async (_url: unknown, _options?: unknown) => {
    const reply = replies.shift();
    if (!reply) throw Error("offline");
    return reply;
  });
  const options = {
    fetchImplementation: get,
    baseUrl: "https://example.invalid",
    tokenProvider: vi.fn(async () => ({ userId: scope.accountId, token: "fake-test" })),
  };
  const store = new Map<string, Uint8Array>();
  const files = {
    list: () => [...store.keys()],
    save: async (key: string, b: Uint8Array) => {
      store.set(key, b.slice());
    },
    exists: (key: string, n: number) => store.get(key)?.length === n,
    read: async (key: string) => store.get(key) ?? null,
    remove: (key: string) => {
      store.delete(key);
    },
  };
  const personal = createPersonalDocumentRepository(f.db, {
    enabled: () => true,
    account: f.getAccount,
    files,
    directory: createPersonalDocumentTransport(f.getAccount, options),
    download: (id, d) =>
      createTripDocumentOriginalTransport(f.getAccount, options).readInbox(id, d),
  });
  const repo = createImportDocumentsRepository(f.db, f.getAccount, f.captures, personal);
  replies.push(page([doc]));
  expect(await personal.refresh(scope)).toBe(true);
  const inbox = "PERSONAL_INBOX" as const;
  const [row] = await repo.list(scope, inbox);
  const read = () => repo.original(scope, inbox, row.captureId);
  return {
    f,
    scope,
    doc,
    page,
    payload,
    replies,
    get,
    store,
    files,
    personal,
    repo,
    inbox,
    row,
    read,
  };
}
it("discovers metadata only, verifies bytes on demand, reopens offline and evicts a hidden copy", async () => {
  const {
    f,
    scope,
    doc,
    page,
    payload,
    replies,
    get,
    store,
    files,
    personal,
    repo,
    inbox,
    row,
    read,
  } = await setup();
  expect(get).toHaveBeenCalledTimes(1);
  expect(row).toMatchObject({
    cloudOriginal: "INBOX",
    localAvailable: false,
    visibility: "PRIVATE",
    tripId: null,
  });
  await expect(repo.readBatchMaterial(scope, inbox, row.captureId)).rejects.toThrow(
    "NOT_FOUND",
  );
  await expect(
    repo.read({ ...scope, tripId: randomUUID() }, "TRIP", row.captureId),
  ).rejects.toThrow();
  replies.push(payload());
  expect((await read()).bytes).toEqual(bytes);
  expect(get.mock.calls[1][0]).toBe(
    "https://example.invalid/v2/me/documents/" + doc.documentId + "/original",
  );
  f.reopen();
  await reconcileDocumentCache(f.db, files);
  expect((await read()).document.localAvailable).toBe(true);
  expect(get).toHaveBeenCalledTimes(2);
  replies.push(page([doc]));
  expect(await personal.refresh(scope)).toBe(false);
  replies.push(page([]));
  expect(await personal.refresh(scope)).toBe(true);
  expect(store.size).toBe(0);
  await expect(read()).rejects.toThrow("NOT_FOUND");
});
it("isolates a retained capture from online metadata and prevents corrupt cache reuse after a switch", async () => {
  const { f, scope, payload, replies, store, repo, inbox, read } = await setup();
  await f.submit(1);
  const first = await repo.list(scope, inbox, { limit: 1 });
  const second = await repo.list(scope, inbox, { before: first[0] });
  expect(second).toHaveLength(1);
  expect(second[0].captureId).not.toBe(first[0].captureId);
  replies.push(payload());
  await read();
  for (const b of store.values()) b[0] ^= 1;
  await expect(read()).rejects.toThrow("offline");
  expect(store.size).toBe(0);
  await f.switchTo(randomUUID());
  await expect(read()).rejects.toThrow();
  expect(
    await repo.list(await captureAccountRequestContext("", f.getAccount), inbox),
  ).toEqual([]);
});
it("applies only complete monotonic snapshots and coalesces concurrent wakes", async () => {
  const { scope, doc, page, replies, get, personal, repo, inbox, row } = await setup();
  const docs = Array.from({ length: 101 }, () => randomUUID())
    .sort()
    .map((documentId) => ({ ...doc, documentId }));
  const cursor = docs[99].documentId;
  const first = () => page(docs.slice(0, 100), cursor);
  for (const responses of [
    [first(), new Response(null, { status: 409 })],
    [first(), page(docs.slice(100), null, "b".repeat(64))],
    [page([doc, doc])],
    [first(), page([docs[99]])],
    [first()],
  ]) {
    replies.push(...responses);
    await expect(personal.refresh(scope)).rejects.toThrow();
    expect(await repo.list(scope, inbox)).toEqual([row]);
  }
  replies.push(first(), page(docs.slice(100)));
  get.mockClear();
  expect(await Promise.all([personal.refresh(scope), personal.refresh(scope)])).toEqual([
    true,
    true,
  ]);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[1][0]).toContain("?after=" + cursor + "&version=" + version);
  const rows = await repo.list(scope, inbox, { limit: 100 });
  expect(rows).toHaveLength(100);
  expect(await repo.list(scope, inbox, { before: rows[99] })).toHaveLength(1);
});
it("rejects a late directory after switching identities", async () => {
  const { f, scope, page, get, personal, repo, inbox, row } = await setup();
  get.mockImplementationOnce(async () => {
    await f.switchTo(randomUUID());
    return page([]);
  });
  await expect(personal.refresh(scope)).rejects.toThrow();
  await f.switchTo(scope.accountId);
  expect(
    await repo.list(await captureAccountRequestContext("", f.getAccount), inbox),
  ).toEqual([row]);
});

it("recovers a same-length corrupt Capture from its exact private copy without overwriting retained bytes", async () => {
  const { f, doc, scope, repo, inbox, payload, replies, store } = await setup();
  const ids = [doc.documentId, randomUUID()];
  await createImportDocumentsLocalWriter(f.db, f.getAccount, {
    now,
    // Simulate a damaged disk read with matching metadata, without disabling immutability.
    sha256: async () => doc.sha256,
    newId: () => ids.shift()!,
  })(scope, doc.title, doc.mediaType, { bytes: new Uint8Array(bytes.length) });
  const rows = await repo.list(scope, inbox);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    captureId: doc.documentId,
    cloudOriginal: "INBOX",
    cloud: { receipt: doc.receiptId },
  });
  replies.push(payload());
  const recovered = await repo.original(scope, inbox, doc.documentId);
  expect(recovered.bytes).toEqual(bytes);
  expect(store.size).toBe(1);
  expect(f.sql.prepare("select bytes from local_capture_payloads").get()?.bytes).toEqual(
    new Uint8Array(bytes.length),
  );
  f.reopen();
  expect((await repo.original(scope, inbox, doc.documentId)).bytes).toEqual(bytes);
  f.sql.exec(
    "update personal_document_directory set descriptor=json_set(descriptor,'$.sha256',lower(hex(randomblob(32))))",
  );
  await expect(repo.original(scope, inbox, doc.documentId)).rejects.toThrow("INTEGRITY");
});
