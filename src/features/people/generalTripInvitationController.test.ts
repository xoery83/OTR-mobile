import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { ApiClientError } from "@/data/api/client";
import type { GeneralInviteCommand } from "@/data/api/generalInviteContracts";
import { createGeneralTripInvitationController } from "./generalTripInvitationController";
import { encodeTripInvitationQr } from "./encodeTripInvitationQr";

afterEach(() => vi.unstubAllEnvs());

async function fixture() {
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
    account, delivery, attempts: {
      readGeneralInvite: async () => retained,
      executeGeneralInviteOnce: execute,
      recoverGeneralInvite: async () => ({ status: "ABSENT_UNCONFIRMED" }),
      clearResolvedGeneralInvite: async () => undefined,
    },
  });
  await controller.load();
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
