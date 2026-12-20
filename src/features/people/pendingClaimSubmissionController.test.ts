import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { ApiClientError } from "@/data/api/client";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { createGeneralClaimIntake } from "@/data/repositories/generalClaimIntake";
import { createMemberClaimAttemptRepository } from "@/data/repositories/memberClaimAttemptRepository";
import { createClaimResolutionRepository, resolutionIntentDigest } from "@/data/repositories/claimResolutionRepository";
import type { ClaimResolutionCommand } from "@/data/api/claimResolutionContracts";
import type { DirectedClaimPeopleReadback } from "./directedInviteControllers";
import { createPendingClaimSubmissionController } from "./pendingClaimSubmissionController";

async function fixture(direct = false) {
  let accountId = randomUUID();
  const account = async () => accountId, context = await captureAccountRequestContext(randomUUID(), account);
  const inviteId = randomUUID(), personId = randomUUID();
  const invitation = vi.fn(async () => ({ version: 1 as const, accountId: context.accountId,
    invitation: { inviteId, tripId: context.tripId, personId, personName: "Traveler 李", tripName: "Trip QA",
      status: "PENDING" as const, expiresAt: "2026-11-22T00:00:00Z" } }));
  const preview = vi.fn(async (_context: typeof context, input: {
    requestId: string; inviteId: string; requestedPersonId: string; acceptDirectedAccount?: true;
  }) => {
    const { acceptDirectedAccount, ...reference } = input;
    return {
      ...reference, tripId: context.tripId, claimantAccountId: context.accountId, proposedAccess: "READ" as const,
      previewDigest: "a".repeat(64), expiresAt: "2026-11-22T00:00:00Z",
      ...(direct && acceptDirectedAccount ? {
        acceptDirectedAccount,
        directedAccountSummary: { inviterName: "Leon", destination: "Nelson", startDate: null, endDate: null },
      } : {}),
    };
  });
  const rows = new Map<string, string>();
  const storage = { getItem: async (key: string) => rows.get(key) ?? null,
    setItem: async (key: string, value: string) => { rows.set(key, value); }, deleteItem: async (key: string) => { rows.delete(key); } };
  const execute = vi.fn(async (_context: typeof context, command: ClaimResolutionCommand) => ({ status: "RECORDED" as const,
    snapshot: null, receipt: { receiptVersion: 2 as const, operationId: command.operationId, requestId: command.requestId,
      actorAccountId: context.accountId, tripId: context.tripId, commandKind: command.kind,
      intentDigest: resolutionIntentDigest(context, command), beforeRevision: null, afterRevision: 1,
      outcome: direct ? "LINKED" as const : "PENDING_REVIEW" as const, acceptedAt: "2026-11-16T00:00:00Z",
      effects: { linkedPersonId: direct ? personId : null, personCreateReceipt: null, provisionalRevocation: null } } }));
  const recover = vi.fn(async () => ({ status: "ABSENT_UNCONFIRMED" as const }));
  const attempts = createMemberClaimAttemptRepository(storage, account, undefined, { execute, recover });
  const refreshAndReadPeople = vi.fn(async (): Promise<DirectedClaimPeopleReadback> => ({
    status: "EXECUTED", context, refreshGeneration: 17,
    accepted: {
      certificate: {
        epoch: randomUUID(), revision: "1", access_revision: 1, applied_generation: 17,
        actor_person_binding_hash: "a".repeat(64), roster_hash: "b".repeat(64),
        manifest_sha256: "c".repeat(64), ordinary_order_version: 1,
      },
      people: [{ personId, connected: true, isCurrentActor: true }],
    },
  }));
  const retainDirectedSelection = vi.fn(async () => {});
  const ports = { account, invitations: { invitation }, reader: { preview }, attempts,
    refreshAndReadPeople, retainDirectedSelection };
  return { context, inviteId, personId, invitation, preview, execute, recover, rows, storage, attempts, ports, refreshAndReadPeople,
    open: () => createPendingClaimSubmissionController(context, inviteId, ports),
    switch() { accountId = randomUUID(); advanceAccountGeneration(); } };
}
it("requires actual recipient detail and server preview without writing an attempt on open/cancel", async () => {
  const f = await fixture(), c = f.open();
  await c.submit(); expect(f.execute).not.toHaveBeenCalled();
  await c.load();
  expect(c.getSnapshot()).toMatchObject({ phase: "READY", invitation: { personName: "Traveler 李", personId: f.personId } });
  expect(f.preview.mock.calls[0][1]).toEqual({ inviteId: f.inviteId, requestedPersonId: f.personId, requestId: c.getSnapshot().requestId, acceptDirectedAccount: true });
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
  expect(f.execute.mock.calls[0][1]).not.toHaveProperty("acceptDirectedAccount");
  expect(f.ports.retainDirectedSelection).not.toHaveBeenCalled();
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

it.each(["current member", "stale roster", "different actor"] as const)(
  "uses current membership evidence when reopening an original general link (%s)",
  async mode => {
    const f = await fixture();
    const reference = { requestId: randomUUID(), inviteId: f.inviteId, tripId: f.context.tripId };
    const verified = { ...reference, accountId: f.context.accountId, expiresAt: "2026-12-10T00:00:00Z" };
    const verify = vi.fn(async () => verified);
    const people = vi.fn(async () => ({
      ...verified, version: 1 as const, tripName: "Trip QA",
      persons: [{ personId: f.personId, displayName: "Traveler 李" }], nextPersonId: null,
    }));
    const release = vi.fn(async () => {});
    if (mode !== "current member") {
      const read = await f.refreshAndReadPeople();
      if (read.status !== "EXECUTED" || !read.accepted) throw Error("Missing fixture roster");
      f.refreshAndReadPeople.mockClear();
      f.refreshAndReadPeople.mockResolvedValueOnce(mode === "stale roster"
        ? { ...read, refreshGeneration: read.refreshGeneration + 1 }
        : { ...read, accepted: { ...read.accepted,
          people: [{ personId: f.personId, connected: true, isCurrentActor: false }] } });
    }
    const controller = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, {
      requestId: reference.requestId, reference: async () => reference, verify, people, release,
    });
    await controller.load();
    const joined = mode === "current member";
    expect(controller.getSnapshot()).toMatchObject({
      phase: joined ? "ALREADY_JOINED" : "CHOOSE_PERSON", requestId: reference.requestId, operationId: null,
    });
    expect(f.refreshAndReadPeople).toHaveBeenCalledExactlyOnceWith(f.context);
    expect(release.mock.calls).toEqual(joined ? [[f.context, reference.requestId]] : []);
    expect(verify).toHaveBeenCalledTimes(joined ? 0 : 1);
    expect(people).toHaveBeenCalledTimes(joined ? 0 : 1);
    await controller.submit();
    expect(f.preview).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  },
);

it.each([false, true])("submits the selected Person after verifying the Trip invitation (preview retried: %s)", async retry => {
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
  if (retry) f.preview.mockRejectedValueOnce(new ApiClientError("Unavailable", "http", 503, "CLAIM_RESOLUTION_UNAVAILABLE"));
  await c.submit();
  const selection = { requestId, inviteId: f.inviteId, requestedPersonId: f.personId };
  expect(f.preview.mock.calls).toEqual(retry ? [[f.context, selection], [f.context, selection]] : [[f.context, selection]]);
  expect(f.execute.mock.calls[0][1]).toMatchObject({ requestId, requestedPersonId: f.personId, explicitConsent: true });
  expect(c.getSnapshot().phase).toBe("RECORDED");
  const reopen = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, { requestId, verify, people });
  await reopen.load();
  expect(reopen.getSnapshot().phase).toBe("RECORDED");
  expect(verify).toHaveBeenCalledOnce();
  expect(f.execute).toHaveBeenCalledOnce();
});

it("leaves a targeted link intact if it reaches the general request screen", async () => {
  const f = await fixture();
  const verifyOrigin = vi.fn();
  const intake = createGeneralClaimIntake(f.storage, f.ports.account, verifyOrigin);
  const original = await intake.capture({
    tripId: f.context.tripId, inviteId: f.inviteId, purpose: "PERSON_CLAIM", token: `tml1_${"b".repeat(64)}`,
  });
  await intake.confirmAccount(f.context, original.requestId);
  const people = vi.fn();
  const release = vi.fn(intake.cancel);
  const controller = createPendingClaimSubmissionController(f.context, f.inviteId, f.ports, {
    requestId: original.requestId, reference: intake.generalReference, verify: intake.verify, people, release,
  });
  await controller.load();
  expect(controller.getSnapshot().phase).toBe("UNAVAILABLE");
  expect(f.refreshAndReadPeople).not.toHaveBeenCalled();
  expect(people).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
  expect(verifyOrigin).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
  expect(await intake.continuationReference()).toMatchObject({ reference: original, targeted: true });
});

it.each(["closed", "twice unavailable", "account changed"] as const)(
  "does not dispatch a claim if its preview is %s",
  async failure => {
    const f = await fixture(), c = f.open();
    const unavailable = new ApiClientError("Unavailable", "http", 503, "CLAIM_RESOLUTION_UNAVAILABLE");
    f.preview.mockImplementationOnce(async () => {
      if (failure === "account changed") f.switch();
      if (failure === "closed") throw new ApiClientError("Closed", "http", 503, "CLAIM_RESOLUTION_CLOSED");
      throw unavailable;
    });
    if (failure === "twice unavailable") f.preview.mockRejectedValueOnce(unavailable);
    await c.load();
    await c.submit();
    expect(f.preview).toHaveBeenCalledTimes(failure === "twice unavailable" ? 2 : 1);
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.recover).not.toHaveBeenCalled();
    expect(f.rows.size).toBe(0);
  },
);

it.each(["retry", "disposed", "different code", "generation changed"] as const)(
  "uses the bounded preview response to decide whether to retry (%s)",
  async mode => {
    const f = await fixture();
    const baseUrl = "https://api.example.test";
    const wire = vi.fn<typeof fetch>();
    const reader = createClaimResolutionRepository(f.ports.account, { baseUrl, fetchImplementation: wire },
      async () => ({ userId: await f.ports.account(), token: "synthetic-only" }));
    const c = createPendingClaimSubmissionController(f.context, f.inviteId, { ...f.ports, reader });
    wire.mockImplementationOnce(async () => {
      if (mode === "disposed") c.dispose();
      if (mode === "generation changed") advanceAccountGeneration();
      return Response.json({
        error: { code: mode === "different code" ? "OTHER_UNAVAILABLE" : "CLAIM_RESOLUTION_UNAVAILABLE" },
      }, { status: 503 });
    }).mockImplementationOnce(async (_url, init) =>
      Response.json(await f.preview(f.context, JSON.parse(String(init?.body)))));

    await c.load();
    expect(wire).toHaveBeenCalledTimes(mode === "retry" ? 2 : 1);
    for (const [url, init] of wire.mock.calls) {
      expect(String(url)).toBe(`${baseUrl}/v2/trips/${f.context.tripId}/claim-requests/preview`);
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBeNull();
    }
    if (mode === "retry") {
      expect(wire.mock.calls[1][1]?.body).toBe(wire.mock.calls[0][1]?.body);
      expect(c.getSnapshot().phase).toBe("READY");
    }
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.recover).not.toHaveBeenCalled();
    expect(f.rows.size).toBe(0);
  },
);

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


it("accepts a server-qualified directed Account invitation once and opens only after verified membership", async () => {
  const f = await fixture(true);
  const c = f.open();
  await c.load();
  expect(c.getSnapshot()).toMatchObject({ phase: "READY", preview: { acceptDirectedAccount: true } });
  await Promise.all([c.submit(), c.submit()]);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.execute.mock.calls[0][1]).toMatchObject({
    acceptDirectedAccount: true, requestedPersonId: f.personId, explicitConsent: true,
  });
  expect(f.ports.retainDirectedSelection).toHaveBeenCalledExactlyOnceWith(f.context, f.inviteId);
  expect(f.ports.retainDirectedSelection).toHaveBeenCalledBefore(f.execute);
  expect(f.refreshAndReadPeople).toHaveBeenCalledExactlyOnceWith(f.context);
  expect(c.getSnapshot().phase).toBe("JOINED");
  expect(await f.attempts.readResolution(f.context)).toBeNull();
});

it("recovers a direct acceptance after lost response, then retries only the independent readback", async () => {
  const f = await fixture(true), c = f.open();
  await c.load();
  f.execute.mockRejectedValueOnce(Error("response lost"));
  await c.submit();
  expect(c.getSnapshot().phase).toBe("UNKNOWN");
  const saved = (await f.attempts.readResolution(f.context))!;
  const result = await f.execute.getMockImplementation()!(f.context, saved.original);
  f.recover.mockResolvedValueOnce({ status: "FOUND", receipt: result.receipt } as never);
  f.refreshAndReadPeople.mockResolvedValueOnce({ status: "UNKNOWN", context: f.context });
  c.dispose();
  const reopened = f.open();
  await reopened.load();
  await reopened.checkOriginal();
  expect(reopened.getSnapshot()).toMatchObject({ phase: "READBACK", operationId: saved.original.operationId });
  expect(f.recover).toHaveBeenCalledOnce();
  await reopened.checkOriginal();
  expect(reopened.getSnapshot().phase).toBe("JOINED");
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.recover).toHaveBeenCalledOnce();
});

it("shows a switch path without exposing details when the active Account cannot see the invitation", async () => {
  const f = await fixture(true), c = f.open();
  f.invitation.mockRejectedValueOnce(new ApiClientError("Not visible", "http", 404, "DIRECTED_INVITE_NOT_VISIBLE"));
  await c.load();
  expect(c.getSnapshot()).toMatchObject({ phase: "ACCOUNT_UNAVAILABLE", invitation: null, preview: null });
  await c.submit();
  expect(f.preview).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
});

it("never dispatches when a different original prevents retaining the direct invitation reference", async () => {
  const f = await fixture(true), c = f.open();
  await c.load();
  f.ports.retainDirectedSelection.mockRejectedValueOnce(Error("PENDING_CLAIM_OTHER_ORIGINAL_REQUIRED"));
  await c.submit();
  expect(c.getSnapshot().phase).toBe("UNAVAILABLE");
  expect(f.execute).not.toHaveBeenCalled();
});
