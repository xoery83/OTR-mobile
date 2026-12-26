import { randomUUID } from "node:crypto";
import { expect, it, vi, afterEach } from "vitest";
import {
  fixture,
  now,
  sha256,
} from "../repositories/__fixtures__/captureBatchAssessment";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import { createImportDocumentsLocalWriter } from "../repositories/importDocumentsRepository";
import {
  personalTransfers,
  observePersonalUpload,
  readPersonalUploadState,
} from "./documentUploadQueue";
import { createDocumentUploadWorker } from "./documentUploadWorker";
import { getNormalTripQueueActivity } from "./tripNormalQueueActivity";
import { createSyncEngine } from "./syncEngine";
import { createSyncOperationRepository } from "./syncOperationRepository";

vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../auth/sessionAccessToken", () => ({ sessionAccessToken: vi.fn() }));
afterEach(() => {
  vi.unstubAllEnvs();
});
async function setup() {
  const f = fixture(true, 98);
  const scope = await captureAccountRequestContext("", f.getAccount);
  const bytes = new TextEncoder().encode("%PDF-test");
  const write = createImportDocumentsLocalWriter(f.db, f.getAccount, {
    now,
    newId: randomUUID,
    sha256,
  });
  await write(scope, "Hotel.pdf", "application/pdf", { bytes });
  const id = String(f.sql.prepare("select id from local_capture_inbox").get()?.id);
  const hash = await sha256(bytes);
  vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT", scope.accountId);
  vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX", "1");
  const calls: string[] = [];
  const replies: Response[] = [];
  const upload = createDocumentUploadWorker(f.getAccount, {
    baseUrl: "https://example.invalid",
    tokenProvider: async () => ({ userId: scope.accountId, token: "synthetic" }),
    fetchImplementation: async (url, options) => {
      calls.push(options?.method + " " + String(url).split("invalid")[1]);
      if (options?.method === "PUT")
        expect(new Uint8Array(options.body as ArrayBuffer)).toEqual(bytes);
      const reply = replies.shift();
      if (!reply) throw Error("DROPPED_REPLY");
      return reply;
    },
  });
  const queue = personalTransfers(scope, {
    db: f.db,
    account: f.getAccount,
    enabled: () => true,
    read: f.captures.getForSourceHandoff,
    upload,
  });
  const status = () => f.sql.prepare("select status from sync_operations").all();
  return { f, scope, bytes, id, hash, calls, replies, queue, status };
}
it("preserves an explicitly queued local PDF through lost commit, failed readback and restart", async () => {
  const { f, scope, bytes, id, hash, calls, replies, queue, status } = await setup();
  const readState = () => readPersonalUploadState(f.db, f.getAccount, scope, id);
  const changed = vi.fn(),
    otherScope = vi.fn();
  const stop = observePersonalUpload(scope, id, changed);
  const stopOther = observePersonalUpload(
    { ...scope, accountId: randomUUID() },
    id,
    otherScope,
  );
  expect(await readState()).toBe("idle");
  expect(status()).toEqual([]);
  const [operationId, other] = await Promise.all([queue.enqueue(id), queue.enqueue(id)]);
  expect(operationId).toEqual(other);
  expect(await readState()).toBe("queued");
  const activity = () =>
    getNormalTripQueueActivity(f.db, { accountId: scope.accountId, newTripsFrom: now() });
  expect((await activity()).actionableNow).toBe(1);
  vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX", "0");
  expect((await activity()).actionableNow).toBe(0);
  vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX", "1");
  const generic = vi.fn();
  await createSyncEngine(createSyncOperationRepository(f.db, f.getAccount), {
    push: generic,
  }).run("AUTHENTICATED_ONLINE");
  expect(generic).not.toHaveBeenCalled();
  const sessionId = randomUUID(),
    receipt = randomUUID();
  const state = (state: string) =>
    Response.json({
      state,
      sessionId,
      operationId,
      documentId: id,
      contentVersion: 1,
      byteSize: bytes.length,
      sha256: hash,
      receiptId: state === "BOUND" ? receipt : null,
    });
  const payload = (data: Uint8Array) =>
    new Response(Uint8Array.from(data).buffer, {
      headers: {
        "Cache-Control": "private, no-store",
        Vary: "Authorization",
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.length),
        "X-OTR-Content-Version": "1",
        ETag: '"' + hash + '"',
      },
    });
  replies.push(new Response(null, { status: 404 }), state("RESERVED"), state("VERIFIED"));
  await queue.wake();
  expect(status()).toEqual([{ status: "RETRYABLE" }]);
  expect((await activity()).nextActionableAt).toBeGreaterThan(Date.now());
  f.reopen();
  expect((await f.captures.getForSourceHandoff(id)).bytes).toEqual(bytes);
  const retry = () =>
    f.sql.exec(
      "update sync_operations set next_attempt_at=null where status='RETRYABLE'",
    );
  retry();
  replies.push(state("BOUND"), payload(new Uint8Array(bytes.length)));
  await queue.wake();
  expect(status()).toEqual([{ status: "RETRYABLE" }]);
  retry();
  replies.push(state("BOUND"), payload(bytes));
  await queue.wake();
  await queue.wake();
  expect(status()).toEqual([{ status: "COMPLETED" }]);
  expect(await readState()).toBe("verified");
  expect(changed).toHaveBeenCalledTimes(5);
  expect(otherScope).not.toHaveBeenCalled();
  stop();
  stopOther();
  const base = "/v2/me/document-uploads/" + operationId;
  const original = "GET /v2/me/documents/" + id + "/original";
  expect(calls).toEqual([
    "GET " + base,
    "POST " + base,
    "PUT " + base + "/content",
    "POST " + base + "/commit",
    "GET " + base,
    original,
    "GET " + base,
    original,
  ]);
  expect(scope.tripId).toBe("");
  expect((await f.captures.getForSourceHandoff(id)).bytes).toEqual(bytes);
});
it("refuses to upload a personal capture once assigned and blocks a different account", async () => {
  const { f, scope, id, queue, calls, status } = await setup();
  await queue.enqueue(id);
  const trip = randomUUID();
  f.sql
    .prepare(
      "INSERT INTO ledger_actor_context(user_id,journey_id,role,capabilities_json,updated_at) VALUES(?,?,'owner','{}',?)",
    )
    .run(await f.getAccount(), trip, now());
  await f.captures.assign(id, trip, 1);
  await queue.wake();
  expect(status()).toEqual([{ status: "CONFLICT" }]);
  expect(await readPersonalUploadState(f.db, f.getAccount, scope, id)).toBe("conflict");
  await f.switchTo(randomUUID());
  await expect(queue.wake()).rejects.toThrow();
  expect(calls).toEqual([]);
});
