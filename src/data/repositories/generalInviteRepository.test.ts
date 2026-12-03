import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { createGeneralInviteRepository } from "./generalInviteRepository";
import { createMemberClaimAttemptRepository } from "./memberClaimAttemptRepository";
import { tripGeneralInviteBoundary } from "../../../backend/src/tripGeneralInviteHttp";
import type { GeneralInviteAuthority, GeneralInviteIssue } from "@/data/api/generalInviteContracts";

async function fixture() {
  let accountId = randomUUID(); const account = async () => accountId;
  const context = await captureAccountRequestContext(randomUUID(), account);
  const original = { operationId: randomUUID(), expiresAt: null, maxUses: 1 };
  const receipt = { receiptVersion: 3 as const, operationId: original.operationId, actorAccountId: context.accountId,
    tripId: context.tripId, inviteId: randomUUID(), intentDigest: "a".repeat(64), sourceFingerprint: "b".repeat(64),
    purpose: "PERSON_CLAIM" as const, outcome: "GENERAL_INVITE_ISSUED" as const, expiresAt: "2026-11-23T00:00:00Z",
    maxUses: original.maxUses, acceptedAt: "2026-11-16T00:00:00Z" };
  const issue = vi.fn<GeneralInviteAuthority["issue"]>(async () => ({ status: "RECORDED", receipt }));
  const recover = vi.fn<GeneralInviteAuthority["recover"]>(async () => ({ status: "ABSENT_UNCONFIRMED" }));
  const token = "synthetic share-only bearer";
  const delivery = vi.fn<GeneralInviteAuthority["delivery"]>(async () => ({ accountId: context.accountId, tripId: context.tripId,
    operationId: original.operationId, inviteId: receipt.inviteId, token, expiresAt: receipt.expiresAt }));
  const lifecycle = vi.fn<NonNullable<GeneralInviteAuthority["lifecycle"]>>(async () => ({ status: "DENIED" }));
  const current = vi.fn<NonNullable<GeneralInviteAuthority["current"]>>(async () => null);
  const port = { issue, recover, delivery, lifecycle, current };
  const wire = vi.fn<typeof fetch>(async (url, init) => tripGeneralInviteBoundary(new Request(url, init), { id: context.accountId, accountClass: "NORMAL_ACCOUNT" }, port));
  const authority = createGeneralInviteRepository(account, { baseUrl: "https://api.example.test", fetchImplementation: wire },
    async () => ({ userId: accountId, token: "synthetic-unit-normal" }));
  const rows = new Map<string, string>();
  const storage = { getItem: vi.fn(async (key: string) => rows.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => { rows.set(key, value); }), deleteItem: vi.fn(async (key: string) => { rows.delete(key); }) };
  const open = () => createMemberClaimAttemptRepository(storage, account, undefined, undefined, authority);
  return { account, context, original, receipt, token, port, wire, authority, rows, storage, open,
    switch() { accountId = randomUUID(); advanceAccountGeneration(); } };
}
it("uses normal HTTP and a single existing private slot; accepted archive survives cold reopen without blocking resolution", async () => {
  const f = await fixture(), a = f.open();
  await a.executeGeneralInviteOnce(f.context, f.original);
  expect(f.port.issue).toHaveBeenCalledExactlyOnceWith({ actorAccountId: f.context.accountId, tripId: f.context.tripId }, f.original);
  expect((await a.readGeneralInvite(f.context))?.receipt).toEqual(f.receipt);
  await expect(a.executeGeneralInviteOnce(f.context, { ...f.original, operationId: randomUUID() })).rejects.toThrow("RECOVER_ORIGINAL");
  await a.clearResolvedGeneralInvite(f.context, f.original.operationId);
  expect((await f.open().readGeneralInvite(f.context))?.receipt).toEqual(f.receipt);
  expect(await f.open().readResolution(f.context)).toBeNull();
  await f.open().clearResolvedGeneralInvite(f.context, f.original.operationId);
  await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow("ALREADY_RESOLVED");
  expect(f.port.issue).toHaveBeenCalledOnce();
});
it("cold UNKNOWN reads the original operation only; missing recovery never frees a new dispatch", async () => {
  const f = await fixture(), a = f.open(); f.wire.mockRejectedValueOnce(Error("response lost"));
  await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow();
  expect((await f.open().readGeneralInvite(f.context))?.original).toEqual(f.original);
  await expect(f.open().recoverGeneralInvite(f.context)).resolves.toEqual({ status: "ABSENT_UNCONFIRMED" });
  expect(f.port.recover).toHaveBeenCalledExactlyOnceWith({ actorAccountId: f.context.accountId, tripId: f.context.tripId }, f.original.operationId);
  await expect(f.open().clearResolvedGeneralInvite(f.context, f.original.operationId)).rejects.toThrow("UNRESOLVED");
  await expect(f.open().executeGeneralInviteOnce(f.context, { ...f.original, operationId: randomUUID() })).rejects.toThrow("RECOVER_ORIGINAL");
  expect(f.wire).toHaveBeenCalledTimes(2); expect(f.port.issue).not.toHaveBeenCalled();
});
it("retains recovered receipt and cannot reinterpret foreign variant or changed intent as accepted", async () => {
  const f = await fixture(), a = f.open(); f.wire.mockRejectedValueOnce(Error("lost"));
  await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow();
  f.port.recover.mockResolvedValueOnce({ status: "FOUND", receipt: f.receipt });
  await expect(a.recoverGeneralInvite(f.context)).resolves.toEqual({ status: "FOUND", receipt: f.receipt });
  await expect(f.authority.delivery(f.context, { ...f.original, maxUses: 2 }, f.receipt)).rejects.toThrow("BINDING");
  expect(f.port.delivery).not.toHaveBeenCalled();
  f.port.issue.mockResolvedValueOnce({ status: "RECORDED", receipt: { ...f.receipt, actorAccountId: randomUUID() } });
  await expect(f.authority.issue(f.context, f.original)).resolves.toEqual({ status: "UNAVAILABLE" });
});
it("exposes bearer only through explicit fresh delivery, never original receipt or private checkpoint", async () => {
  const f = await fixture(), a = f.open(); await a.executeGeneralInviteOnce(f.context, f.original);
  await a.clearResolvedGeneralInvite(f.context, f.original.operationId);
  expect(f.port.delivery).not.toHaveBeenCalled();
  const value = await f.authority.delivery(f.context, f.original, f.receipt);
  expect(value.token).toBe(f.token); expect(f.port.delivery).toHaveBeenCalledOnce();
  expect(JSON.stringify([...f.rows])).not.toContain(f.token);
  expect(JSON.stringify(f.receipt)).not.toContain(f.token);
  f.port.delivery.mockResolvedValueOnce(null);
  await expect(f.authority.delivery(f.context, f.original, f.receipt)).rejects.toThrow();
  f.port.delivery.mockRejectedValueOnce(Error(f.token));
  await expect(f.authority.delivery(f.context, f.original, f.receipt)).rejects.not.toThrow(f.token);
});
it.each(["CONFLICT", "DENIED", "CLOSED"] as const)("archives only fresh typed %s no-mutation and never reuses that operation", async status => {
  const f = await fixture(), a = f.open(); f.port.issue.mockResolvedValueOnce({ status });
  await a.executeGeneralInviteOnce(f.context, f.original);
  expect((await a.readGeneralInvite(f.context))?.rejection).not.toBeNull();
  await a.clearResolvedGeneralInvite(f.context, f.original.operationId);
  await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow("ALREADY_RESOLVED");
});
it("generic HTTP409 and recovery closure/conflict preserve the original UNKNOWN", async () => {
  const f = await fixture(), a = f.open(); f.wire.mockResolvedValueOnce(Response.json({ error: { code: "UNKNOWN" } }, { status: 409 }));
  await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow();
  f.port.recover.mockResolvedValueOnce({ status: "CLOSED" });
  await a.recoverGeneralInvite(f.context); expect((await a.readGeneralInvite(f.context))?.rejection).toBeNull();
  f.port.recover.mockResolvedValueOnce({ status: "CONFLICT" }); await a.recoverGeneralInvite(f.context);
  expect((await a.readGeneralInvite(f.context))?.rejection).toBeNull();
  await expect(a.clearResolvedGeneralInvite(f.context, f.original.operationId)).rejects.toThrow("UNRESOLVED");
  await expect(a.executeGeneralInviteOnce(f.context, { ...f.original, operationId: randomUUID() })).rejects.toThrow("RECOVER_ORIGINAL_REQUIRED");
});
it("checks valid input/storage before POST and never overwrites v1/v2 originals", async () => {
  const f = await fixture(), a = f.open();
  await expect(a.executeGeneralInviteOnce(f.context, { operationId: randomUUID(), expiresAt: null } as GeneralInviteIssue)).rejects.toThrow();
  expect(f.wire).not.toHaveBeenCalled();
  f.storage.setItem.mockRejectedValueOnce(Error("unavailable"));
  await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow(); expect(f.wire).not.toHaveBeenCalled();
  const key = `otr.member-claim-attempt.v1.${f.context.accountId}.${f.context.tripId}`;
  f.rows.set(key, JSON.stringify({ version: 1, accountId: f.context.accountId, tripId: f.context.tripId,
    original: { kind: "CLAIM_PERSON", tripId: f.context.tripId, operationId: randomUUID(), personId: randomUUID(), inviteId: randomUUID(), explicitConsent: true }, outcome: null, rejection: null }));
  const before = [...f.rows]; await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow("RECOVER_ORIGINAL");
  expect([...f.rows]).toEqual(before); expect(f.wire).not.toHaveBeenCalled();
});
it("fences a late delivery after account switch", async () => {
  const f = await fixture(); f.port.delivery.mockImplementationOnce(async () => { f.switch(); return { accountId: f.context.accountId,
    tripId: f.context.tripId, operationId: f.original.operationId, inviteId: f.receipt.inviteId, token: f.token, expiresAt: f.receipt.expiresAt }; });
  await expect(f.authority.delivery(f.context, f.original, f.receipt)).rejects.toThrow();
});

it.each([403, 503])("keeps a lost original after HTTP%s recovery refusal", async (status) => {
  const f = await fixture(), a = f.open();
  f.wire.mockRejectedValueOnce(Error("lost"));
  await expect(a.executeGeneralInviteOnce(f.context, f.original)).rejects.toThrow();
  const bytes = [...f.rows.values()][0];
  f.wire.mockResolvedValueOnce(Response.json(status === 403 ? { error: { code: "DENIED" } } : { status: "CLOSED" }, { status }));
  await a.recoverGeneralInvite(f.context).catch(() => undefined);
  expect([...f.rows.values()][0]).toBe(bytes);
  await expect(a.clearResolvedGeneralInvite(f.context, f.original.operationId)).rejects.toThrow("UNRESOLVED");
});
it("does not clear a historical rejection whose initial-execution provenance is absent", async () => {
  const f = await fixture(), a = f.open();
  f.port.issue.mockResolvedValueOnce({ status: "DENIED" });
  await a.executeGeneralInviteOnce(f.context, f.original);
  const [key, raw] = [...f.rows.entries()][0]; const prior = JSON.parse(raw); delete prior.rejectionSource;
  const bytes = JSON.stringify(prior); f.rows.set(key, bytes);
  f.port.recover.mockResolvedValueOnce({ status: "CONFLICT" });
  await f.open().recoverGeneralInvite(f.context);
  expect(f.rows.get(key)).toBe(bytes);
  await expect(f.open().clearResolvedGeneralInvite(f.context, f.original.operationId)).rejects.toThrow("UNRESOLVED");
  f.port.recover.mockResolvedValueOnce({ status: "FOUND", receipt: f.receipt });
  await f.open().recoverGeneralInvite(f.context);
  expect((await f.open().readGeneralInvite(f.context))?.receipt).toEqual(f.receipt);
  await f.open().clearResolvedGeneralInvite(f.context, f.original.operationId);
});

it("uses zero network calls to open a Trip invitation and shares in one explicit action", async () => {
  const f = await fixture();
  const { createGeneralTripInvitationController } = await import("@/features/people/generalTripInvitationController");
  const attempts = f.open();
  const controller = createGeneralTripInvitationController(f.context, {
    account: f.account, attempts, delivery: f.authority.delivery,
  });
  let accepted: Extract<Awaited<ReturnType<GeneralInviteAuthority["issue"]>>, { status: "RECORDED" }>["receipt"] = f.receipt;
  f.port.issue.mockImplementationOnce(async (_scope, input) => {
    accepted = { ...f.receipt, ...input, expiresAt: new Date(Date.now() + 60_000).toISOString() };
    return { status: "RECORDED", receipt: accepted };
  });
  f.port.delivery.mockImplementation(async (_scope, operationId) => ({
    accountId: f.context.accountId, tripId: f.context.tripId, inviteId: accepted.inviteId,
    operationId, token: f.token, expiresAt: accepted.expiresAt,
  }));
  await controller.load();
  expect(controller.getSnapshot().phase).toBe("EMPTY");
  expect(f.wire).not.toHaveBeenCalled();
  const openShare = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined);
  await Promise.all([controller.issueAndShare(() => true, openShare), controller.issueAndShare(() => true, openShare)]);
  expect(controller.getSnapshot().phase).toBe("READY");
  expect(f.wire).toHaveBeenCalledTimes(2);
  expect(f.port.issue).toHaveBeenCalledOnce();
  expect(f.port.delivery).toHaveBeenCalledOnce();
  const url = new URL(openShare.mock.calls[0][0]);
  expect(url.searchParams.get("token")).toBe(f.token);
  expect(JSON.stringify([...f.rows])).not.toContain(f.token);

  const reopened = createGeneralTripInvitationController(f.context, {
    account: f.account, attempts: f.open(), delivery: f.authority.delivery,
  });
  await reopened.load();
  expect(reopened.getSnapshot().phase).toBe("READY");
  expect(f.wire).toHaveBeenCalledTimes(2);
  await reopened.share(() => true, openShare);
  expect(f.port.delivery).toHaveBeenCalledTimes(2);
  expect(f.port.issue).toHaveBeenCalledOnce();
});

it("recovers only the original after a lost issue response and never opens a share sheet", async () => {
  const f = await fixture();
  const { createGeneralTripInvitationController } = await import("@/features/people/generalTripInvitationController");
  const attempts = f.open(), openShare = vi.fn();
  const c = createGeneralTripInvitationController(f.context, {
    account: f.account, attempts, delivery: f.authority.delivery,
  });
  await c.load();
  f.wire.mockRejectedValueOnce(Error("lost response"));
  await c.issueAndShare(() => true, openShare);
  const saved = await attempts.readGeneralInvite(f.context);
  expect(c.getSnapshot().phase).toBe("UNKNOWN");
  await c.issueAndShare(() => true, openShare);
  await c.checkOriginal(() => true);
  expect(f.wire).toHaveBeenCalledTimes(2);
  expect(f.port.recover).toHaveBeenCalledExactlyOnceWith(
    { actorAccountId: f.context.accountId, tripId: f.context.tripId }, saved!.original.operationId,
  );
  expect(f.port.delivery).not.toHaveBeenCalled();
  expect(openShare).not.toHaveBeenCalled();
  expect(c.getSnapshot().phase).toBe("UNKNOWN");
});

it("shows an existing member request immediately and does not dispatch a new invitation", async () => {
  const f = await fixture();
  const { createGeneralTripInvitationController } = await import("@/features/people/generalTripInvitationController");
  const key = `otr.member-claim-attempt.v1.${f.context.accountId}.${f.context.tripId}`;
  f.rows.set(key, JSON.stringify({
    version: 1, accountId: f.context.accountId, tripId: f.context.tripId,
    original: {
      kind: "CLAIM_PERSON", tripId: f.context.tripId, operationId: randomUUID(),
      personId: randomUUID(), inviteId: randomUUID(), explicitConsent: true,
    },
    outcome: null, rejection: null,
  }));
  const before = [...f.rows], share = vi.fn();
  const controller = createGeneralTripInvitationController(f.context, {
    account: f.account, attempts: f.open(), delivery: f.authority.delivery,
  });
  await controller.load();
  expect(controller.getSnapshot().phase).toBe("OTHER_ORIGINAL");
  await controller.issueAndShare(() => true, share);
  expect(f.wire).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
  expect([...f.rows]).toEqual(before);
});

it("reuses the retained lifecycle receipt to share only the replacement and keeps close across reopen", async () => {
  const f = await fixture();
  const { createGeneralTripInvitationController } = await import("@/features/people/generalTripInvitationController");
  const attempts = f.open();
  f.receipt.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await attempts.executeGeneralInviteOnce(f.context, f.original);
  const replacement = { ...f.receipt, operationId: randomUUID(), inviteId: randomUUID() };
  const { expiresAt: _expiresAt, maxUses: _maxUses, ...base } = f.receipt;
  const rotated = { ...base, operationId: randomUUID(), outcome: "GENERAL_INVITE_ROTATED" as const, replacement };
  f.port.lifecycle.mockImplementation(async (_scope, command) => {
    if (command.kind === "ROTATE") {
      expect(command.inviteId).toBe(f.receipt.inviteId);
      return { status: "RECORDED", receipt: { ...rotated, operationId: command.operationId } };
    }
    expect(command.inviteId).toBe(replacement.inviteId);
    return { status: "RECORDED", receipt: { ...base, operationId: command.operationId, inviteId: command.inviteId, outcome: "GENERAL_INVITE_CLOSED" } };
  });
  f.port.delivery.mockImplementation(async (_scope, operationId) => ({
    accountId: f.context.accountId, tripId: f.context.tripId, inviteId: replacement.inviteId,
    operationId, token: f.token, expiresAt: replacement.expiresAt,
  }));
  const open = () => createGeneralTripInvitationController(f.context, {
    account: f.account, attempts: f.open(), delivery: f.authority.delivery,
  });
  const c = open();
  let phaseAtShare: string | undefined;
  const share = vi.fn(async (_url: string) => {
    phaseAtShare = c.getSnapshot().phase;
  });
  await c.load();
  expect(c.getSnapshot().phase).toBe("READY");
  share.mockImplementationOnce(async () => { throw Error("SHARE_FAILED"); });
  await c.rotate(() => true, share);
  expect(c.getSnapshot()).toMatchObject({ phase: "READY", shareFailed: true });
  await c.share(() => true, share);
  expect(c.getSnapshot()).toMatchObject({ phase: "READY", shareFailed: false });
  expect(phaseAtShare).toBe("BUSY");
  expect(f.port.lifecycle).toHaveBeenCalledOnce();
  expect(f.port.delivery.mock.calls).toEqual(Array.from({ length: 2 }, () => [
    { actorAccountId: f.context.accountId, tripId: f.context.tripId }, replacement.operationId,
  ]));
  expect(new URL(share.mock.calls[1][0]).searchParams.get("inviteId")).toBe(replacement.inviteId);
  expect(JSON.stringify([...f.rows])).not.toContain(f.token);
  const reopened = open();
  await reopened.load();
  await reopened.close(() => true);
  expect(reopened.getSnapshot().phase).toBe("EMPTY");
  const final = open();
  await final.load();
  expect(final.getSnapshot().phase).toBe("EMPTY");
  await final.share(() => true, share);
  expect(share).toHaveBeenCalledTimes(2);
  expect(f.port.issue).toHaveBeenCalledOnce();
});

it("recovers a lost replacement using the original operation and only shares on a new explicit action", async () => {
  const f = await fixture();
  const { createGeneralTripInvitationController } = await import("@/features/people/generalTripInvitationController");
  f.receipt.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await f.open().executeGeneralInviteOnce(f.context, f.original);
  const open = () => createGeneralTripInvitationController(f.context, {
    account: f.account, attempts: f.open(), delivery: f.authority.delivery,
  });
  const share = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined);
  const c = open();
  await c.load();
  f.wire.mockRejectedValueOnce(Error("lost rotation response"));
  await c.rotate(() => true, share);
  expect(c.getSnapshot().phase).toBe("UNKNOWN");
  const original = (await f.open().readGeneralInvite(f.context))!.original;
  expect(original).toMatchObject({ kind: "ROTATE", inviteId: f.receipt.inviteId });
  const replacement = { ...f.receipt, operationId: randomUUID(), inviteId: randomUUID() };
  const { expiresAt: _expiresAt, maxUses: _maxUses, ...base } = f.receipt;
  f.port.recover.mockResolvedValueOnce({ status: "FOUND", receipt: { ...base, operationId: original.operationId,
    outcome: "GENERAL_INVITE_ROTATED", replacement } });
  f.port.delivery.mockImplementation(async (_scope, operationId) => ({
    accountId: f.context.accountId, tripId: f.context.tripId, inviteId: replacement.inviteId,
    operationId, token: f.token, expiresAt: replacement.expiresAt,
  }));
  const reopened = open();
  await reopened.load();
  expect(reopened.getSnapshot().phase).toBe("UNKNOWN");
  await reopened.checkOriginal(() => true);
  expect(f.port.recover).toHaveBeenCalledExactlyOnceWith(
    { actorAccountId: f.context.accountId, tripId: f.context.tripId }, original.operationId,
  );
  expect(f.port.lifecycle).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
  await reopened.share(() => true, share);
  expect(share).toHaveBeenCalledOnce();
  expect(new URL(share.mock.calls[0][0]).searchParams.get("inviteId")).toBe(replacement.inviteId);
});

it("requests compatible management metadata on the existing authenticated GET", async () => {
  const f = await fixture();
  const snapshot = {
    accountId: f.context.accountId, tripId: f.context.tripId, inviteId: f.receipt.inviteId,
    issueOperationId: f.original.operationId, status: "OPEN" as const, revision: 2,
    expiresAt: null, maxUses: 1, managementOnly: true as const,
  };
  f.port.current.mockResolvedValueOnce(snapshot);
  expect(await f.authority.current(f.context)).toEqual(snapshot);
  const [, init] = f.wire.mock.calls[0];
  expect(init?.method).toBe("GET");
  expect(new Headers(init?.headers).get("OTR-Trip-Invite-State")).toBe("2");
  expect(f.port.issue).not.toHaveBeenCalled();
  expect(f.port.delivery).not.toHaveBeenCalled();
});
