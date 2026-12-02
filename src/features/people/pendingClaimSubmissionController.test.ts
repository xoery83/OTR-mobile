import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { createGeneralClaimIntake } from "@/data/repositories/generalClaimIntake";
import { createMemberClaimAttemptRepository } from "@/data/repositories/memberClaimAttemptRepository";
import { resolutionIntentDigest } from "@/data/repositories/claimResolutionRepository";
import type { ClaimResolutionCommand } from "@/data/api/claimResolutionContracts";
import { createPendingClaimSubmissionController } from "./pendingClaimSubmissionController";

async function fixture() {
  let accountId = randomUUID();
  const account = async () => accountId, context = await captureAccountRequestContext(randomUUID(), account);
  const inviteId = randomUUID(), personId = randomUUID();
  const invitation = vi.fn(async () => ({ version: 1 as const, accountId: context.accountId,
    invitation: { inviteId, tripId: context.tripId, personId, personName: "Traveler 李", tripName: "Trip QA",
      status: "PENDING" as const, expiresAt: "2026-11-22T00:00:00Z" } }));
  const preview = vi.fn(async (_context: typeof context, input: { requestId: string; inviteId: string; requestedPersonId: string }) => ({
    ...input, tripId: context.tripId, claimantAccountId: context.accountId, proposedAccess: "READ" as const,
    previewDigest: "a".repeat(64), expiresAt: "2026-11-22T00:00:00Z",
  }));
  const rows = new Map<string, string>();
  const storage = { getItem: async (key: string) => rows.get(key) ?? null,
    setItem: async (key: string, value: string) => { rows.set(key, value); }, deleteItem: async (key: string) => { rows.delete(key); } };
  const execute = vi.fn(async (_context: typeof context, command: ClaimResolutionCommand) => ({ status: "RECORDED" as const,
    snapshot: null, receipt: { receiptVersion: 2 as const, operationId: command.operationId, requestId: command.requestId,
      actorAccountId: context.accountId, tripId: context.tripId, commandKind: command.kind,
      intentDigest: resolutionIntentDigest(context, command), beforeRevision: null, afterRevision: 1,
      outcome: "PENDING_REVIEW" as const, acceptedAt: "2026-11-16T00:00:00Z",
      effects: { linkedPersonId: null, personCreateReceipt: null, provisionalRevocation: null } } }));
  const recover = vi.fn(async () => ({ status: "ABSENT_UNCONFIRMED" as const }));
  const attempts = createMemberClaimAttemptRepository(storage, account, undefined, { execute, recover });
  const ports = { account, invitations: { invitation }, reader: { preview }, attempts };
  return { context, inviteId, personId, invitation, preview, execute, recover, rows, storage, attempts, ports,
    open: () => createPendingClaimSubmissionController(context, inviteId, ports),
    switch() { accountId = randomUUID(); advanceAccountGeneration(); } };
}
it("requires actual recipient detail and server preview without writing an attempt on open/cancel", async () => {
  const f = await fixture(), c = f.open();
  await c.submit(); expect(f.execute).not.toHaveBeenCalled();
  await c.load();
  expect(c.getSnapshot()).toMatchObject({ phase: "READY", invitation: { personName: "Traveler 李", personId: f.personId } });
  expect(f.preview.mock.calls[0][1]).toEqual({ inviteId: f.inviteId, requestedPersonId: f.personId, requestId: c.getSnapshot().requestId });
  expect(f.rows.size).toBe(0); c.dispose();
  await c.submit(); expect(f.execute).not.toHaveBeenCalled();
});
it("submits once using original preview and records only Pending Review, never Connected", async () => {
  const f = await fixture(), c = f.open(); await c.load();
  const requestId = c.getSnapshot().requestId;
  await Promise.all([c.submit(), c.submit()]);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.execute.mock.calls[0][1]).toMatchObject({ kind: "SUBMIT_PENDING_CLAIM", requestId, inviteId: f.inviteId,
    requestedPersonId: f.personId, expectedPreviewDigest: "a".repeat(64), explicitConsent: true, expectedRevision: null });
  expect(c.getSnapshot().phase).toBe("RECORDED"); expect(c.getSnapshot()).not.toHaveProperty("connected");
  await c.submit(); expect(f.execute).toHaveBeenCalledOnce();
});
it("cold recovery retains original identifiers and ABSENT never resends or creates another preview", async () => {
  const f = await fixture(), c = f.open(); await c.load();
  f.execute.mockRejectedValueOnce(Error("response lost")); await c.submit();
  const saved = await f.attempts.readResolution(f.context);
  expect(c.getSnapshot().phase).toBe("UNKNOWN"); c.dispose();
  const reopened = f.open(); await reopened.load(); await reopened.checkOriginal(); await reopened.submit();
  expect(reopened.getSnapshot()).toMatchObject({ phase: "UNKNOWN", requestId: saved!.original.requestId,
    operationId: saved!.original.operationId, preview: null, invitation: null });
  expect(f.preview).toHaveBeenCalledOnce(); expect(f.execute).toHaveBeenCalledOnce(); expect(f.recover).toHaveBeenCalledOnce();
});
it("reads an already recorded original without requesting a new preview or executing again", async () => {
  const f = await fixture(), c = f.open(); await c.load(); await c.submit();
  const reopened = f.open(); await reopened.load(); await reopened.checkOriginal();
  expect(reopened.getSnapshot().phase).toBe("RECORDED");
  expect(f.execute).toHaveBeenCalledOnce(); expect(f.recover).not.toHaveBeenCalled(); expect(f.preview).toHaveBeenCalledOnce();
});
it("denies foreign or expired invitation before preview and rejects preview identity drift", async () => {
  for (const kind of ["foreign", "expired", "claimed", "revoked", "preview"] as const) {
    const f = await fixture(), c = f.open();
    if (kind === "foreign") f.invitation.mockResolvedValueOnce({ ...await f.invitation(), accountId: randomUUID() });
    const terminal = { expired: "EXPIRED", claimed: "CLAIMED", revoked: "REVOKED" } as const;
    if (kind in terminal) {
      const detail = await f.invitation();
      f.invitation.mockResolvedValueOnce({
        ...detail,
        invitation: { ...detail.invitation, status: terminal[kind as keyof typeof terminal] as "PENDING" },
      });
    }
    if (kind === "preview") f.preview.mockImplementationOnce(async (_context, input) => ({ ...input, tripId: f.context.tripId,
      claimantAccountId: randomUUID(), proposedAccess: "READ", previewDigest: "a".repeat(64), expiresAt: "2026-11-22T00:00:00Z" }));
    await c.load(); await c.submit(); expect(c.getSnapshot().phase).toBe(kind in terminal ? terminal[kind as keyof typeof terminal] : "UNAVAILABLE");
    expect(c.getSnapshot().invitation).toBeNull();
    expect(f.execute).not.toHaveBeenCalled(); if (kind !== "preview") expect(f.preview).not.toHaveBeenCalled();
  }
});
it("does not replace an unresolved original belonging to another invitation", async () => {
  const f = await fixture(), c = f.open(); await c.load(); f.execute.mockRejectedValueOnce(Error("lost")); await c.submit();
  const before = [...f.rows];
  const other = createPendingClaimSubmissionController(f.context, randomUUID(), f.ports); await other.load(); await other.submit();
  expect(other.getSnapshot().phase).toBe("UNAVAILABLE"); expect([...f.rows]).toEqual(before); expect(f.execute).toHaveBeenCalledOnce();
});
it("suppresses late preview after Account/generation switch and cannot submit old context", async () => {
  const f = await fixture(), c = f.open();
  const original = f.preview.getMockImplementation()!;
  f.preview.mockImplementationOnce(async (...args) => { f.switch(); return original(...args); });
  await c.load(); await c.submit(); expect(c.getSnapshot().phase).not.toBe("READY"); expect(f.execute).not.toHaveBeenCalled();
});

it("restores a historical unproven rejection through the same original receipt without resubmitting", async () => {
  const f = await fixture(), c = f.open(); await c.load();
  f.execute.mockRejectedValueOnce(Error("lost response"));
  await c.submit(); c.dispose();
  const original = (await f.attempts.readResolution(f.context))!.original;
  const [key, raw] = [...f.rows][0];
  const legacy = JSON.stringify({ ...JSON.parse(raw), rejection: { kind: "CONFLICT_WITHOUT_MUTATION", currentRevision: null } });
  f.rows.set(key, legacy);
  const reopened = f.open(); await reopened.load();
  expect(reopened.getSnapshot()).toMatchObject({ phase: "UNKNOWN", operationId: original.operationId });
  f.recover.mockResolvedValueOnce({ status: "CONFLICT" } as never);
  await reopened.checkOriginal();
  expect(reopened.getSnapshot().phase).toBe("UNKNOWN");
  expect(f.rows.get(key)).toBe(legacy);
  const recorded = await f.execute.getMockImplementation()!(f.context, original);
  f.recover.mockResolvedValueOnce({ status: "FOUND", receipt: recorded.receipt } as never);
  await reopened.checkOriginal();
  expect(reopened.getSnapshot().phase).toBe("RECORDED");
  await reopened.submit();
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.recover).toHaveBeenCalledTimes(2);
});

it("looks up the exact submitted invitation after its verified receipt is archived", async () => {
  const f = await fixture();
  const controller = f.open();
  await controller.load();
  await controller.submit();
  const retained = await f.attempts.readResolution(f.context);
  expect(retained?.receipt?.outcome).toBe("PENDING_REVIEW");
  await f.attempts.clearResolvedResolution(f.context, retained!.original.operationId);
  expect(await f.attempts.readResolution(f.context)).toBeNull();
  expect(await f.attempts.readSubmittedInvitationRequests(f.context))
    .toEqual(new Map([[f.inviteId, retained!.original.requestId]]));
  expect(await f.attempts.readRecipientHistoryTrips(f.context)).toEqual([f.context.tripId]);
  f.switch();
  await expect(f.attempts.readRecipientHistoryTrips(f.context)).rejects.toThrow();
  expect(f.execute).toHaveBeenCalledOnce();
});

it("verifies a shared Trip invitation before showing its roster and submits only the explicitly selected Person", async () => {
  const f = await fixture();
  const requestId = randomUUID();
  const verified = {
    requestId, inviteId: f.inviteId, tripId: f.context.tripId,
    accountId: f.context.accountId, expiresAt: "2026-12-10T00:00:00Z",
  };
  const verify = vi.fn(async () => verified);
  const people = vi.fn(async () => ({
    ...verified, version: 1 as const, tripName: "Trip QA",
    persons: [{ personId: f.personId, displayName: "Traveler 李" }], nextPersonId: null,
  }));
  const c = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, { requestId, verify, people });
  await c.load();
  expect(c.getSnapshot()).toMatchObject({ phase: "CHOOSE_PERSON", requestId });
  expect(verify).toHaveBeenCalledExactlyOnceWith(f.context, { requestId, inviteId: f.inviteId });
  expect(people).toHaveBeenCalledExactlyOnceWith(f.context, { requestId, inviteId: f.inviteId, afterPersonId: null });
  expect(f.invitation).not.toHaveBeenCalled();
  await c.choosePerson(randomUUID());
  await c.submit();
  expect(f.preview).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
  await c.choosePerson(f.personId);
  expect(c.getSnapshot()).toMatchObject({ phase: "READY", invitation: null, preview: null, selectedGeneralPersonId: f.personId });
  expect(f.preview).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
  await c.submit();
  expect(f.preview).toHaveBeenCalledExactlyOnceWith(f.context, { requestId, inviteId: f.inviteId, requestedPersonId: f.personId });
  expect(f.execute.mock.calls[0][1]).toMatchObject({ requestId, requestedPersonId: f.personId, explicitConsent: true });
  expect(c.getSnapshot().phase).toBe("RECORDED");
  const reopen = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, { requestId, verify, people });
  await reopen.load();
  expect(reopen.getSnapshot().phase).toBe("RECORDED");
  expect(verify).toHaveBeenCalledOnce();
  expect(f.execute).toHaveBeenCalledOnce();
});

it("does not expose the shared Trip roster if verification returns a different request", async () => {
  const f = await fixture(), people = vi.fn();
  const c = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, {
    requestId: randomUUID(), people,
    verify: async () => ({ ...f.context, inviteId: f.inviteId, expiresAt: "2026-12-10T00:00:00Z", requestId: randomUUID() }),
  });
  await c.load();
  expect(c.getSnapshot().phase).toBe("UNAVAILABLE");
  expect(people).not.toHaveBeenCalled();
  expect(f.preview).not.toHaveBeenCalled();
});

it("releases the shared link after a verified receipt and archives the original", async () => {
  const f = await fixture(), requestId = randomUUID(), release = vi.fn(async () => {});
  const binding = { requestId, inviteId: f.inviteId, tripId: f.context.tripId,
    accountId: f.context.accountId, expiresAt: "2026-12-10T00:00:00Z" };
  const general = { requestId, verify: async () => binding, release,
    people: async () => ({ ...binding, version: 1 as const, tripName: "Trip",
      persons: [{ personId: f.personId, displayName: "Traveler" }], nextPersonId: null }) };
  const c = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, general);
  await c.load();
  await c.choosePerson(f.personId);
  await c.submit();
  expect(c.getSnapshot().phase).toBe("RECORDED");
  expect(release).toHaveBeenCalledExactlyOnceWith(f.context, requestId);
  expect(await f.attempts.readResolution(f.context)).toBeNull();
  expect((await f.attempts.readSubmittedInvitationRequests(f.context)).get(f.inviteId)).toBe(requestId);
});

it.each(["discard", "reserve"])("serializes the original submit and link discard when %s wins", async first => {
  const f = await fixture();
  const verify = vi.fn(async (scope, input) => ({
    accountId: scope.accountId, tripId: scope.tripId, requestId: input.requestId, inviteId: input.inviteId,
    expiresAt: "2026-12-10T00:00:00Z", purpose: "PERSON_CLAIM" as const, verified: true as const,
  }));
  const intake = createGeneralClaimIntake(f.storage, f.ports.account, verify);
  const { requestId } = await intake.capture({
    tripId: f.context.tripId, inviteId: f.inviteId, purpose: "PERSON_CLAIM", token: "opaque",
  });
  await intake.confirmAccount(f.context, requestId);
  const c = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, {
    requestId, verify: intake.verify, assertRequestWithinGate: intake.assertRequestWithinGate,
    people: async () => ({
      version: 1, accountId: f.context.accountId, tripId: f.context.tripId, requestId, inviteId: f.inviteId,
      expiresAt: "2026-12-10T00:00:00Z", tripName: "Trip",
      persons: [{ personId: f.personId, displayName: "Traveler" }], nextPersonId: null,
    }),
  });
  const discard = () => intake.cancel(f.context, requestId,
    scope => f.attempts.assertRequestDiscardableWithinGate(scope, requestId));
  await c.load();
  await c.choosePerson(f.personId);
  if (first === "discard") {
    await discard();
    await c.submit();
    expect(f.execute).not.toHaveBeenCalled();
  } else {
    f.execute.mockRejectedValueOnce(Error("response lost"));
    await c.submit();
    expect(c.getSnapshot().phase).toBe("UNKNOWN");
    await expect(discard()).rejects.toThrow("RECOVER_ORIGINAL_REQUIRED");
    expect((await intake.reference(f.context)).requestId).toBe(requestId);
  }
});

it.each(["origin response lost", "traveler read failed", "legacy origin", "legacy not visible"])(
  "loads Travelers by the exact retained IDs without another Verify after %s",
  async scenario => {
    const f = await fixture();
    const verify = vi.fn(async (_scope, input) => ({
      accountId: f.context.accountId, tripId: f.context.tripId, requestId: input.requestId, inviteId: input.inviteId,
      purpose: "PERSON_CLAIM" as const, verified: true as const, expiresAt: "2026-12-10T00:00:00Z",
    }));
    const intake = createGeneralClaimIntake(f.storage, f.ports.account, verify);
    const original = await intake.capture({
      tripId: f.context.tripId, inviteId: f.inviteId, purpose: "PERSON_CLAIM", token: "synthetic",
    });
    await intake.confirmAccount(f.context, original.requestId);
    const page = {
      ...original, accountId: f.context.accountId, version: 1 as const,
      tripName: "Trip", expiresAt: "2026-12-10T00:00:00Z",
      persons: [{ personId: f.personId, displayName: "Traveler" }], nextPersonId: null,
    };
    const people = vi.fn(async (): Promise<typeof page | null> => page);
    const open = () => createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, {
      requestId: original.requestId, verify: createGeneralClaimIntake(f.storage, f.ports.account, verify).verify, people,
    });
    const legacyOrigin = scenario === "legacy origin" || scenario === "legacy not visible";
    if (legacyOrigin) {
      const [key, raw] = [...f.rows][0];
      const legacy = JSON.parse(raw);
      delete legacy.originVerificationStarted;
      f.rows.set(key, JSON.stringify(legacy));
    } else {
      if (scenario === "origin response lost") verify.mockRejectedValueOnce(Error("response lost after commit"));
      else people.mockRejectedValueOnce(Error("traveler response timeout"));
      const first = open();
      await first.load();
      expect(first.getSnapshot().phase).toBe("UNAVAILABLE");
      first.dispose();
    }
    if (scenario === "legacy not visible") people.mockResolvedValueOnce(null);
    const resumed = open();
    await resumed.load();
    if (scenario === "legacy not visible") expect(resumed.getSnapshot().phase).toBe("NOT_VISIBLE");
    else expect(resumed.getSnapshot()).toMatchObject({ phase: "CHOOSE_PERSON", requestId: original.requestId });
    expect(people).toHaveBeenLastCalledWith(f.context, {
      requestId: original.requestId, inviteId: f.inviteId, afterPersonId: null,
    });
    expect(verify).toHaveBeenCalledTimes(legacyOrigin ? 0 : 1);
    expect(f.preview).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  },
);
