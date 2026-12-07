import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { ApiClientError } from "@/data/api/client";
import type { GeneralInviteCommand } from "@/data/api/generalInviteContracts";
import { copyGeneralTripInvitation, createGeneralTripInvitationController } from "./generalTripInvitationController";
import { encodeTripInvitationQr } from "./encodeTripInvitationQr";

afterEach(() => vi.unstubAllEnvs());

async function fixture(stable?: Parameters<typeof createGeneralTripInvitationController>[1]["stable"], autoLoad = true) {
  const account = async () => accountId;
  const accountId = randomUUID();
  const context = await captureAccountRequestContext(randomUUID(), account);
  const inviteId = randomUUID();
  const token = "synthetic+opaque/#&";
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  function checkpoint(original: GeneralInviteCommand) {
    return {
      version: 3 as const, accountId, tripId: context.tripId, original, rejection: null,
      receipt: {
        receiptVersion: 3 as const, operationId: original.operationId,
        actorAccountId: accountId, tripId: context.tripId, inviteId,
        intentDigest: "1".repeat(64), sourceFingerprint: "2".repeat(64), purpose: "PERSON_CLAIM" as const,
        outcome: "GENERAL_INVITE_ISSUED" as const, expiresAt, maxUses: null, acceptedAt: new Date().toISOString(),
      },
    };
  }
  let retained: ReturnType<typeof checkpoint> | null = null;
  const execute = vi.fn(async (_scope: typeof context, original: GeneralInviteCommand) => {
    retained = checkpoint(original);
    return { status: "RECORDED" as const, receipt: retained.receipt };
  });
  const record = () => retained!.receipt;
  const delivery = vi.fn(async () => ({ ...record(), token, accountId }));
  const controller = createGeneralTripInvitationController(context, {
    account, delivery, stable, attempts: {
      readGeneralInvite: async () => retained,
      executeGeneralInviteOnce: execute,
      recoverGeneralInvite: async () => ({ status: "ABSENT_UNCONFIRMED" }),
      clearResolvedGeneralInvite: async () => undefined,
    },
  });
  if (autoLoad) await controller.load();
  return { controller, delivery, execute, inviteId, token, expiresAt, record };
}

it("creates and presents a code from the same expiring link as the Share action", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const f = await fixture();
  expect(f.controller.getSnapshot().phase).toBe("EMPTY");
  expect(f.delivery).not.toHaveBeenCalled();
  const presentQr = vi.fn(async (url: string) => encodeTripInvitationQr(url));
  await f.controller.issueAndShare(() => true, presentQr);
  const [url] = presentQr.mock.calls[0];
  expect(presentQr).toHaveBeenCalledExactlyOnceWith(url, f.expiresAt);
  const link = new URL(url);
  expect(link.search).toBe("");
  expect(new URLSearchParams(link.hash.slice(1)).get("token")).toBe(f.token);
  const { modules, runs } = encodeTripInvitationQr(url);
  expect(modules).toBeGreaterThan(21);
  expect(runs.every(({ row, start, length }) => row < modules && start + length <= modules && length > 0)).toBe(true);
  const share = vi.fn(async () => undefined);
  await f.controller.share(() => true, share);
  expect(share).toHaveBeenCalledExactlyOnceWith(url, f.expiresAt);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.delivery).toHaveBeenCalledTimes(2);
  expect(f.controller.getSnapshot()).toMatchObject({ phase: "READY", inviteId: f.inviteId, expiresAt: f.expiresAt });
  expect(JSON.stringify(f.controller.getSnapshot())).not.toContain(f.token);
});

it("does not present a code when the Account changes during authorized delivery", async () => {
  const f = await fixture();
  f.delivery.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    const receipt = f.record();
    return { ...receipt, accountId: receipt.actorAccountId, token: f.token };
  });
  const present = vi.fn(async () => undefined);
  await f.controller.issueAndShare(() => true, present);
  expect(f.delivery).toHaveBeenCalledOnce();
  expect(present).not.toHaveBeenCalled();
});

it("keeps link management busy until automatic sharing completes", async () => {
  const f = await fixture();
  const sharing = Promise.withResolvers<void>();
  const present = vi.fn(() => sharing.promise);
  const phases: string[] = [];
  const unsubscribe = f.controller.subscribe(() => phases.push(f.controller.getSnapshot().phase));
  const issue = f.controller.issueAndShare(() => true, present);
  try {
    await vi.waitFor(() => expect(present).toHaveBeenCalledOnce());
    expect(f.controller.getSnapshot().phase).toBe("BUSY");
    expect(phases).not.toContain("READY");
  } finally {
    unsubscribe();
    sharing.resolve();
    await issue;
  }
  expect(f.controller.getSnapshot().phase).toBe("READY");
});

it.each(["delivery", "presentation"] as const)(
  "keeps the issued invitation available after a %s failure",
  async (failure) => {
    const f = await fixture();
    const present = vi.fn(async () => undefined);
    if (failure === "delivery") f.delivery.mockRejectedValueOnce(new ApiClientError("DELIVERY_FAILED", "http", 503));
    else present.mockRejectedValueOnce(Error("SHARE_FAILED"));
    await f.controller.issueAndShare(() => true, present);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: "READY", shareFailed: true });

    await f.controller.share(() => true, present);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: "READY", shareFailed: false });
    expect(f.execute).toHaveBeenCalledOnce();
    expect(f.delivery.mock.calls).toHaveLength(2);
    expect(present.mock.calls).toHaveLength(failure === "delivery" ? 1 : 2);
  },
);


it("keeps access denial on the unavailable path without opening Share", async () => {
  const f = await fixture();
  f.delivery.mockRejectedValueOnce(new ApiClientError("NOT_DELIVERABLE", "http", 403));
  const present = vi.fn(async () => undefined);
  await f.controller.issueAndShare(() => true, present);
  expect(f.controller.getSnapshot()).toMatchObject({ phase: "UNAVAILABLE", shareFailed: false });
  expect(present).not.toHaveBeenCalled();
  expect(f.execute).toHaveBeenCalledOnce();
});


it("shows the standing QR and copies the same cached link before network readback returns", async () => {
  const background = Promise.withResolvers<"UNAVAILABLE">();
  const invite = {
    status: "OPEN" as const, expiresAt: null, maxUses: null, revision: 2, inviteId: randomUUID(),
    issueOperationId: randomUUID(), url: "otrmobile:///trip-invitations/link?synthetic",
  };
  const stable = {
    read: vi.fn(async () => invite),
    markAcceptedForRefresh: vi.fn(async () => undefined),
    refresh: vi.fn(() => background.promise),
    subscribe: () => () => undefined,
  };
  const f = await fixture(stable, false);
  const preview = vi.fn(async () => undefined);
  const unsubscribe = f.controller.subscribe(() => {
    if (f.controller.getSnapshot().cached && f.controller.getSnapshot().phase === "READY")
      f.controller.previewCached(() => true, preview);
  });
  const load = f.controller.load();
  try {
    await vi.waitFor(() => expect(f.controller.getSnapshot()).toMatchObject({
      phase: "READY", cached: true, expiresAt: null, inviteId: invite.inviteId,
    }));
    await vi.waitFor(() => expect(preview).toHaveBeenCalledExactlyOnceWith(invite.url, null, {
      inviteId: invite.inviteId, issueOperationId: invite.issueOperationId,
    }));
    unsubscribe();
    const copy = vi.fn(async () => undefined);
    await f.controller.share(() => true, copy);
    await f.controller.share(() => true, copy);
    const identity = { inviteId: invite.inviteId, issueOperationId: invite.issueOperationId };
    expect(copy.mock.calls).toEqual([[invite.url, null, identity], [invite.url, null, identity]]);
    expect(f.delivery).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  } finally {
    background.resolve("UNAVAILABLE");
    await load;
    f.controller.dispose();
  }
});

it("retires a locally displayed invitation when background sync records a close", async () => {
  const open = {
    status: "OPEN" as "OPEN" | "CLOSED", expiresAt: null, maxUses: null, revision: 2, inviteId: randomUUID(),
    issueOperationId: randomUUID(), url: "otrmobile:///trip-invitations/link?synthetic" as string | null,
  };
  let wake: (() => void) | undefined;
  const f = await fixture({
    read: async () => open,
    markAcceptedForRefresh: async () => undefined,
    refresh: async () => "AVAILABLE",
    subscribe: callback => { wake = callback; return () => { wake = undefined; }; },
  });
  expect(f.controller.getSnapshot().phase).toBe("READY");
  open.status = "CLOSED";
  open.url = null;
  open.revision += 2;
  wake?.();
  await vi.waitFor(() => expect(f.controller.getSnapshot()).toMatchObject({ phase: "EMPTY", cached: false }));
  const copy = vi.fn(async () => undefined);
  await f.controller.share(() => true, copy);
  expect(copy).not.toHaveBeenCalled();
  expect(f.delivery).not.toHaveBeenCalled();
  f.controller.dispose();
});
it("suppresses a stale local URL when a confirmed close is already known", async () => {
  const invite = {
    status: "OPEN" as const, expiresAt: null, maxUses: null, revision: 2, inviteId: randomUUID(),
    issueOperationId: randomUUID(), url: "otrmobile:///trip-invitations/link?synthetic",
  };
  let wake: (() => void) | undefined;
  const read = vi.fn<() => Promise<typeof invite | null>>(async () => invite);
  const f = await fixture({
    read, markAcceptedForRefresh: async () => undefined, refresh: async () => "UNAVAILABLE",
    subscribe: callback => { wake = callback; return () => { wake = undefined; }; },
  });
  const staleRead = Promise.withResolvers<typeof invite>();
  read.mockImplementationOnce(() => staleRead.promise);
  read.mockImplementation(async () => null);
  const calls = read.mock.calls.length;
  const show = vi.fn(async () => undefined);
  const showing = f.controller.share(() => true, show);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(calls + 1));
  wake?.();
  staleRead.resolve(invite);
  await showing;
  expect(show).not.toHaveBeenCalled();
  f.controller.dispose();
});

it("marks a retained CLOSE receipt before clearing it on offline cold start", async () => {
  const accountId = randomUUID();
  const account = async () => accountId;
  const context = await captureAccountRequestContext(randomUUID(), account);
  const invite = {
    status: "OPEN" as const, expiresAt: null, maxUses: null, revision: 2, inviteId: randomUUID(),
    issueOperationId: randomUUID(), url: "otrmobile:///trip-invitations/link?synthetic",
  };
  const original = { kind: "CLOSE" as const, lifetime: "TRIP" as const, operationId: randomUUID(), inviteId: invite.inviteId };
  const checkpoint = {
    version: 3 as const, accountId, tripId: context.tripId, original, rejection: null,
    receipt: {
      receiptVersion: 3 as const, operationId: original.operationId, inviteId: invite.inviteId,
      actorAccountId: accountId, tripId: context.tripId, intentDigest: "1".repeat(64),
      sourceFingerprint: "2".repeat(64), purpose: "PERSON_CLAIM" as const,
      outcome: "GENERAL_INVITE_CLOSED" as const, acceptedAt: new Date().toISOString(),
    },
  };
  let saved: typeof checkpoint | null = checkpoint;
  let local: typeof invite | null = invite;
  const controller = createGeneralTripInvitationController(context, {
    account, delivery: vi.fn(),
    stable: {
      read: async () => local,
      markAcceptedForRefresh: async () => { local = null; },
      refresh: async () => "UNAVAILABLE",
      subscribe: () => () => undefined,
    },
    attempts: {
      readGeneralInvite: async () => saved,
      executeGeneralInviteOnce: vi.fn(), recoverGeneralInvite: vi.fn(),
      clearResolvedGeneralInvite: async () => { saved = null; },
    },
  });
  await controller.load();
  const phase = controller.getSnapshot().phase;
  const show = vi.fn(async () => undefined);
  await controller.share(() => true, show);
  expect(phase).not.toBe("READY");
  expect(show).not.toHaveBeenCalled();
  controller.dispose();
});

it("opens one stable invite and caches authoritative delivery before presenting it", async () => {
  type Port = NonNullable<Parameters<typeof createGeneralTripInvitationController>[1]["stable"]>;
  let local: Awaited<ReturnType<Port["read"]>> = null;
  let accepted: { inviteId: string; issueOperationId: string } | null = null;
  const url = "otrmobile:///trip-invitations/link?synthetic";
  const stable: Port = {
    read: async () => local,
    markAcceptedForRefresh: async (inviteId, issueOperationId) => { accepted = { inviteId, issueOperationId }; },
    refresh: async () => {
      if (accepted) local = { ...accepted, status: "OPEN", revision: 2, expiresAt: null, maxUses: null, url };
      return "AVAILABLE";
    },
    subscribe: () => () => undefined,
  };
  const f = await fixture(stable);
  const present = vi.fn(async () => undefined);
  await f.controller.issueAndShare(() => true, present);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.execute.mock.calls[0][1]).toMatchObject({ lifetime: "TRIP", expectedInviteId: null, expiresAt: null });
  expect(f.delivery).not.toHaveBeenCalled();
  expect(present).toHaveBeenCalledExactlyOnceWith(url, null, accepted);
  expect(f.controller.getSnapshot()).toMatchObject({ phase: "READY", cached: true, expiresAt: null });
  f.controller.dispose();
});

it("lets a current manager close another manager’s invitation without exposing its link", async () => {
  const identity = { inviteId: randomUUID(), issueOperationId: randomUUID() };
  const f = await fixture({
    read: async () => ({ ...identity, status: "OPEN", revision: 2, expiresAt: null, maxUses: 2, url: null }),
    markAcceptedForRefresh: async () => undefined,
    refresh: async () => "AVAILABLE",
    subscribe: () => () => undefined,
  });
  expect(f.controller.getSnapshot()).toMatchObject({ phase: "MANAGE", cached: false, inviteId: identity.inviteId });
  const show = vi.fn(async () => undefined);
  f.controller.previewCached(() => true, show);
  await f.controller.share(() => true, show);
  await f.controller.issueAndShare(() => true, show);
  await f.controller.close(() => false);
  expect(show).not.toHaveBeenCalled();
  expect(f.delivery).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
  await f.controller.close(() => true);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.execute.mock.calls[0][1]).toMatchObject({ kind: "CLOSE", lifetime: "TRIP", inviteId: identity.inviteId });
  f.controller.dispose();
});

it("copies an existing stable link without replacing it", async () => {
  const url = "otrmobile:///trip-invitations/link?synthetic-existing";
  const inviteId = randomUUID(), issueOperationId = randomUUID();
  const f = await fixture({
    read: async () => ({ inviteId, issueOperationId, status: "OPEN",
      revision: 2, expiresAt: null, maxUses: null, url }),
    markAcceptedForRefresh: async () => undefined,
    refresh: async () => "AVAILABLE",
    subscribe: () => () => undefined,
  });
  const write = vi.fn();
  expect(await copyGeneralTripInvitation(f.controller, () => true, write)).toBe(true);
  expect(write).toHaveBeenCalledExactlyOnceWith(url);
  expect(f.execute).not.toHaveBeenCalled();
  f.controller.dispose();
});

it("copies a newly issued link once and discards delivery after leaving", async () => {
  const f = await fixture();
  const write = vi.fn();
  expect(await copyGeneralTripInvitation(f.controller, () => true, write)).toBe(true);
  expect(write).toHaveBeenCalledOnce();
  expect(f.execute).toHaveBeenCalledOnce();
  let current = true;
  f.delivery.mockImplementationOnce(async () => {
    current = false;
    const receipt = f.record();
    return { ...receipt, accountId: receipt.actorAccountId, token: f.token };
  });
  expect(await copyGeneralTripInvitation(f.controller, () => current, write)).toBe(false);
  expect(write).toHaveBeenCalledOnce();
  expect(f.execute).toHaveBeenCalledOnce();
  f.controller.dispose();
});
