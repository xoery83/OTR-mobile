import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  privateAccountProfileMigration,
  privateAccountProfileOperationMigration,
} from "../db/privateAccountProfileMigration";
import { captureAccountScope } from "./accountRequestContext";
import { advanceAccountGeneration } from "./accountGeneration";
import { createPrivateProfileLocalStore, type PrivateProfileDatabase } from "./privateAccountProfileLocal";
import { privateProfileDraft } from "@/domain/auth/privateAccountProfile";
import { createAccountProfileRepository } from "./accountProfileRepository";
import type {
  PrivateAccountProfileMutation,
  PrivateAccountProfileReceipt,
  PrivateAccountProfileSnapshot,
} from "../api/privateAccountProfileContracts";
vi.mock("./sessionAccessToken", () => ({ sessionAccessToken: vi.fn() }));
const handles = new Set<DatabaseSync>();
const folders: string[] = [];
afterEach(() => {
  for (const db of handles) db.close();
  handles.clear();
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});
async function fixture() {
  const folder = mkdtempSync(join(tmpdir(), "otr-private-profile-"));
  folders.push(folder);
  const path = join(folder, "profile.db");
  let sql = new DatabaseSync(path);
  handles.add(sql);
  sql.exec("CREATE TABLE preserved(value TEXT);INSERT INTO preserved VALUES('original');");
  sql.exec(privateAccountProfileMigration.sql);
  const original = randomUUID();
  let accountId = original;
  let fault: "none" | "aba" | "write" = "none";
  const account = async () => accountId;
  const database: PrivateProfileDatabase = {
    async getFirstAsync<T>(query: string, ...args: unknown[]) {
      return (sql.prepare(query).get(...args as never[]) ?? null) as T;
    },
    async runAsync(query: string, ...args: unknown[]) {
      const result = sql.prepare(query).run(...args as never[]);
      if (fault !== "none") {
        const current = fault; fault = "none";
        if (current === "write") throw Error("FIXTURE_WRITE_FAILED");
        advanceAccountGeneration(); advanceAccountGeneration();
      }
      return result as never;
    },
    async withTransactionAsync(work) {
      sql.exec("BEGIN");
      try { await work(); sql.exec("COMMIT"); }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  };
  const snapshot: PrivateAccountProfileSnapshot = {
    schemaId: "otr.auth.private-profile/1", accountId, revision: 2,
    fields: { displayName: "Display e\u0301", travelDocumentName: {
      mode: "SPLIT", familyName: "王", givenNames: "小明",
    } },
  };
  return {
    account, original, database, snapshot,
    store: createPrivateProfileLocalStore(database, account),
    scope: await captureAccountScope(account),
    sql: () => sql,
    fail(value: typeof fault) { fault = value; },
    switch(value = randomUUID()) { accountId = value; advanceAccountGeneration(); },
    reopen() {
      sql.close(); handles.delete(sql);
      sql = new DatabaseSync(path); handles.add(sql);
      return createPrivateProfileLocalStore(database, account);
    },
  };
}

it("persists an optional Unicode draft across real SQLite reopen without inventing a server snapshot", async () => {
  const f = await fixture();
  const draft = { ...privateProfileDraft(), displayName: "", mode: "UNSPLIT" as const,
    fullName: "山田 e\u0301", familyName: "王", givenNames: "小明", globalAkaDraft: ["  小林 e\u0301  ", ""] };
  await f.store.saveDraft(f.scope, draft);
  expect(await f.reopen().read(f.scope)).toEqual({ accountId: f.original, accepted: null, draft });
  expect(f.sql().prepare("SELECT value FROM preserved").get()).toEqual({ value: "original" });
});

it("isolates Account A/B drafts and rejects stale A→B→A scopes", async () => {
  const f = await fixture();
  await f.store.saveDraft(f.scope, { ...privateProfileDraft(), displayName: "Private A" });
  f.switch();
  await expect(f.store.read(f.scope)).rejects.toThrow("Account changed");
  const b = await captureAccountScope(f.account);
  expect(await f.store.read(b)).toBeNull();
  await f.store.saveDraft(b, { ...privateProfileDraft(), displayName: "Private B" });
  f.switch(f.original);
  await expect(f.store.read(f.scope)).rejects.toThrow("Account changed");
  expect((await f.store.read(await captureAccountScope(f.account)))?.draft.displayName).toBe("Private A");
});

it.each(["aba", "write"] as const)("rolls back a local profile write after %s failure", async (fault) => {
  const f = await fixture(); f.fail(fault);
  await expect(f.store.saveDraft(f.scope, privateProfileDraft())).rejects.toThrow();
  expect(f.sql().prepare("SELECT count(*) AS n FROM account_private_profile_local").get()).toEqual({ n: 0 });
});

it("freezes the caller's mutable draft before asynchronous persistence", async () => {
  const f = await fixture(); const draft = privateProfileDraft();
  const input = { ...draft, displayName: "Original" };
  const save = f.store.saveDraft(f.scope, input); input.displayName = "Changed later";
  await save;
  expect((await f.store.read(f.scope))?.draft.displayName).toBe("Original");
});

it("keeps edited names, inactive format and original CAS base on a newer server read", async () => {
  const f = await fixture(); await f.store.cacheServer(f.scope, f.snapshot);
  const draft = { ...privateProfileDraft(f.snapshot.fields), displayName: "Local edit", fullName: "Kept inactive" };
  await f.store.saveDraft(f.scope, draft);
  const incoming = { ...f.snapshot, revision: 3, fields: { displayName: "Other device" } };
  expect(await f.store.cacheServer(f.scope, incoming)).toMatchObject({ kind: "DRAFT_PRESERVED", incoming });
  expect(await f.reopen().read(f.scope)).toEqual({ accountId: f.original, accepted: f.snapshot, draft });
});

it("refuses older revisions and changed fields at the same revision", async () => {
  const f = await fixture(); await f.store.cacheServer(f.scope, f.snapshot);
  await expect(f.store.cacheServer(f.scope, { ...f.snapshot, revision: 1 })).rejects.toThrow("STALE_SNAPSHOT");
  await expect(f.store.cacheServer(f.scope, { ...f.snapshot, fields: {} })).rejects.toThrow("SNAPSHOT_CHANGED");
  expect((await f.store.read(f.scope))?.accepted).toEqual(f.snapshot);
});

it("rejects a foreign response or corrupt persisted identity without exposing another profile", async () => {
  const f = await fixture();
  await expect(f.store.cacheServer(f.scope, { ...f.snapshot, accountId: randomUUID() }))
    .rejects.toThrow("ACCOUNT_MISMATCH");
  await f.store.cacheServer(f.scope, f.snapshot);
  f.sql().prepare("UPDATE account_private_profile_local SET accepted_snapshot_json=?")
    .run(JSON.stringify({ ...f.snapshot, accountId: randomUUID() }));
  await expect(f.store.read(f.scope)).rejects.toThrow("LOCAL_INVALID");
});

it("caches only a successful matching scoped API response through the existing repository", async () => {
  const f = await fixture();
  const repository = createAccountProfileRepository(f.account,
    { baseUrl: "https://api.example.test", fetchImplementation: async () => Response.json(f.snapshot) },
    async () => ({ userId: f.original, token: "unit-only-token" }), f.database);
  expect(await repository.readPrivate(f.scope)).toEqual(f.snapshot);
  expect((await repository.local?.read(f.scope))?.accepted).toEqual(f.snapshot);
  expect(repository.local).not.toHaveProperty("cacheServer");
});


async function syncFixture(options: { historical?: boolean; revision?: number } = {}) {
  const f = await fixture();
  const draft = {
    ...privateProfileDraft(),
    displayName: "旅行者 e\u0301",
    mode: "UNSPLIT" as const,
    fullName: "Željko 王",
    globalAkaDraft: ["  旅人  ", "Zoë"],
  };
  if (options.historical) await f.store.saveDraft(f.scope, draft);
  f.sql().exec(privateAccountProfileOperationMigration.sql);
  let snapshot: PrivateAccountProfileSnapshot = {
    schemaId: "otr.auth.private-profile/1",
    accountId: f.original,
    revision: options.revision ?? 0,
    fields: {},
  };
  let online = true;
  let dropResponse = false;
  let versionRace = false;
  let gatewayConflict = false;
  let hideReceipt = false;
  let receipt: PrivateAccountProfileReceipt | undefined;
  const submitted: PrivateAccountProfileMutation[] = [];
  const recovered: string[] = [];
  const wire = vi.fn(async (target: RequestInfo | URL, request?: RequestInit) => {
    const path = new URL(String(target)).pathname;
    if (request?.method === "POST") {
      const mutation = JSON.parse(String(request.body)) as PrivateAccountProfileMutation;
      expect(request.headers).toMatchObject({ "Idempotency-Key": mutation.operationId });
      expect(mutation.expectedRevision).toBe(snapshot.revision);
      submitted.push(mutation);
      if (versionRace) {
        snapshot = { ...snapshot, revision: snapshot.revision + 1, fields: { displayName: "Other device" } };
        return Response.json({ error: { code: "PROFILE_CONFLICT" } }, { status: 409 });
      }
      snapshot = { ...snapshot, revision: snapshot.revision + 1, fields: { ...snapshot.fields, ...mutation.changes } };
      receipt = {
        schemaId: "otr.auth.private-profile-receipt/1",
        accountId: f.original,
        operationId: mutation.operationId,
        revision: snapshot.revision,
        recordedAt: "2026-12-07T05:00:00Z",
      };
      if (dropResponse) throw Error("Fixture lost response after commit");
      if (gatewayConflict) return new Response("Gateway conflict", { status: 409 });
      return Response.json(receipt);
    }
    if (path.endsWith("/recovery")) {
      recovered.push(path.split("/").at(-2)!);
      return Response.json(!hideReceipt && receipt ? { status: "APPLIED", receipt } : { status: "ABSENT_UNCONFIRMED" });
    }
    return Response.json(snapshot);
  });
  function repository() {
    return createAccountProfileRepository(f.account,
      { baseUrl: "https://api.example.test", fetchImplementation: wire },
      async () => ({ userId: await f.account(), token: "unit-only-token" }),
      f.database, { isOnline: async () => online });
  }
  return {
    ...f, repository, draft, wire, submitted, recovered,
    offline() { online = false; },
    reconnect() { online = true; },
    loseResponse() { dropResponse = true; },
    changeServerDuringSave() { versionRace = true; },
    reportGatewayConflict() { gatewayConflict = true; },
    hideOriginalReceipt() { hideReceipt = true; },
    exposeOriginalReceipt() { hideReceipt = false; },
  };
}

it("keeps historical profile fields private until re-save and independently reads all accepted name fields", async () => {
  const f = await syncFixture({ historical: true });
  const profile = f.repository().sync!;
  expect((await profile.refresh(f.scope))?.draft).toEqual(f.draft);
  expect(f.submitted).toEqual([]);
  const result = await profile.save(f.scope, f.draft);
  expect(f.submitted).toHaveLength(1);
  expect(f.submitted[0]?.changes).toEqual({
    displayName: f.draft.displayName,
    travelDocumentName: { mode: "UNSPLIT", fullName: f.draft.fullName },
    globalAka: f.draft.globalAkaDraft,
  });
  expect(result?.accepted?.fields).toEqual(f.submitted[0]?.changes);
  expect(result?.pending).toBeUndefined();
  expect(f.wire.mock.calls.at(-1)?.[1]?.method).toBe("GET");
});

it("stages an offline save durably and sends its exact operation once across simultaneous cold refreshes", async () => {
  const f = await syncFixture();
  f.offline();
  const pending = await f.repository().sync!.save(f.scope, f.draft);
  expect(pending?.pending?.phase).toBe("STAGED");
  expect(f.wire).not.toHaveBeenCalled();
  f.reopen();
  f.reconnect();
  const first = f.repository();
  const second = f.repository();
  await Promise.all([first.sync!.refresh(f.scope), second.sync!.refresh(f.scope)]);
  expect(f.submitted).toEqual([pending?.pending?.mutation]);
  expect((await first.local!.read(f.scope))?.accepted?.revision).toBe(1);
});

it("recovers only the original operation after a lost response and leaves absent recovery unresolved", async () => {
  const f = await syncFixture();
  f.loseResponse();
  const lost = await f.repository().sync!.save(f.scope, f.draft);
  expect(lost?.pending?.phase).toBe("DISPATCHED");
  expect(lost?.accepted).toBeNull();
  const original = lost?.pending?.mutation.operationId;
  f.reopen();
  f.hideOriginalReceipt();
  expect((await f.repository().sync!.refresh(f.scope))?.pending?.mutation.operationId).toBe(original);
  f.exposeOriginalReceipt();
  const result = await f.repository().sync!.refresh(f.scope);
  expect(f.recovered).toEqual([original, original]);
  expect(f.submitted).toHaveLength(1);
  expect(result?.accepted?.revision).toBe(1);
  expect(result?.pending).toBeUndefined();
});

it("never overwrites an independent server revision and preserves its explicitly saved draft", async () => {
  const f = await syncFixture({ historical: true, revision: 2 });
  const result = await f.repository().sync!.save(f.scope, f.draft);
  expect(result?.accepted).toBeNull();
  expect(result?.pending?.phase).toBe("CONFLICT");
  expect(result?.draft).toEqual(f.draft);
  expect(f.submitted).toEqual([]);
  await f.repository().sync!.refresh(f.scope);
  expect(f.submitted).toEqual([]);
});

it("keeps a Profile HTTP 409 terminal across cold refresh, reconnect, and saving another local edit", async () => {
  const f = await syncFixture();
  f.changeServerDuringSave();
  const result = await f.repository().sync!.save(f.scope, f.draft);
  expect(result?.pending).toEqual({ phase: "CONFLICT", mutation: f.submitted[0] });
  expect(result?.draft).toEqual(f.draft);
  expect(f.submitted).toHaveLength(1);
  expect(f.submitted[0]?.expectedRevision).toBe(0);

  f.reopen();
  f.offline();
  await f.repository().sync!.refresh(f.scope);
  f.reconnect();
  const first = f.repository();
  await Promise.all([first.sync!.refresh(f.scope), f.repository().sync!.refresh(f.scope)]);
  const draft = { ...f.draft, displayName: "Retain my local change" };
  const edited = await first.sync!.save(f.scope, draft);
  expect(edited?.pending).toEqual(result?.pending);
  expect(edited?.draft).toEqual(draft);
  expect(f.submitted).toHaveLength(1);
  expect(f.recovered).toEqual([]);
  expect(f.wire).toHaveBeenCalledTimes(2);
});

it("an unverified Profile 409 preserves UNKNOWN and reads the original receipt after restart", async () => {
  const f = await syncFixture();
  f.reportGatewayConflict();
  const result = await f.repository().sync!.save(f.scope, f.draft);
  expect(result?.pending).toEqual({ phase: "DISPATCHED", mutation: f.submitted[0] });
  expect(result?.draft).toEqual(f.draft);

  f.reopen();
  const accepted = await f.repository().sync!.refresh(f.scope);
  expect(f.recovered).toEqual([f.submitted[0]?.operationId]);
  expect(f.submitted).toHaveLength(1);
  expect(accepted?.pending).toBeUndefined();
  expect(accepted?.accepted?.revision).toBe(1);
});

it("fences a staged A operation from B, including after A→B→A", async () => {
  const f = await syncFixture();
  f.offline();
  const pending = await f.repository().sync!.save(f.scope, f.draft);
  expect(pending?.pending).toBeDefined();
  f.reconnect();
  f.switch();
  await expect(f.repository().sync!.refresh(f.scope)).rejects.toThrow("Account changed");
  const b = await captureAccountScope(f.account);
  expect(await f.repository().local!.read(b)).toBeNull();
  expect(f.wire).not.toHaveBeenCalled();
  f.switch(f.original);
  await expect(f.repository().sync!.refresh(f.scope)).rejects.toThrow("Account changed");
  expect(f.wire).not.toHaveBeenCalled();
});

it("rejects an oversized multibyte Profile save before staging or calling the transport", async () => {
  const f = await syncFixture();
  const profile = f.repository();
  await expect(profile.sync!.save(f.scope, { ...f.draft, displayName: "旅".repeat(5500) }))
    .rejects.toThrow("PRIVATE_PROFILE_CHANGES_TOO_LARGE");
  expect(await profile.local!.read(f.scope)).toBeNull();
  expect(f.wire).not.toHaveBeenCalled();
});
