import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { GuestRecoveryFiles } from "./guestAdoptionRecovery";
import { advanceAccountGeneration, getAccountGeneration } from "./accountGeneration";
import { prepareGuestInertCaptureAdoption } from "./guestInertCaptureAdoption";
import { canonicalGuestCapture, readGuestCapturePreparation } from "./guestCapturePartition";
import { cleanupGuestCaptureFixture, guestCaptureRecoveryFixture } from "./__fixtures__/guestCaptureRecoverySqlite";

const deps = vi.hoisted(() => ({
  guest: vi.fn(), read: vi.fn(), store: vi.fn(), freeze: vi.fn(),
  files: vi.fn(), transport: vi.fn(), cancellation: vi.fn(),
  revoke: vi.fn(), uuid: vi.fn(),
}));
vi.mock("@/domain/localId", () => ({ createUuid: deps.uuid }));
vi.mock("./authRepository", () => ({
  requireCommittedGuestPrincipal: deps.guest,
  guestVerificationSession: { readUnstartedForCleanup: deps.read, store: deps.store },
}));
vi.mock("./guestHandoffInventory", () => ({
  freezeGuestHandoffInventory: { prepareInertCapture: deps.freeze },
}));
vi.mock("./guestRecoveryFiles", () => ({ createGuestRecoveryFiles: deps.files }));
vi.mock("./guestAdoptionTransport", () => ({ createGuestAdoptionTransport: deps.transport }));
vi.mock("./guestCaptureCancellation", () => ({ openGuestCaptureCancellation: deps.cancellation }));
vi.mock("./devSupabaseAuth", () => ({
  revokeSupabaseDevSession: deps.revoke, SupabaseDevAuthError: class extends Error {},
}));
afterEach(() => { vi.resetAllMocks(); cleanupGuestCaptureFixture(); });

async function setup(existing: boolean) {
  const source = await guestCaptureRecoveryFixture();
  const { sourceGuestLocalId, targetAccountId, adoptionId, inventorySha256 } = source.preparation;
  const binding = { sourceGuestLocalId, targetAccountId, adoptionId };
  const expected = { ...binding, contractVersion: 2 as const, inventorySha256 };
  const initial = canonicalGuestCapture(source.preparation);
  const raw = new Map(existing ? [["prepared", initial]] : []);
  const create = vi.fn<GuestRecoveryFiles["create"]>(async (id, name, text) => {
    expect(id).toBe(adoptionId);
    if (raw.has(name)) throw Error("IMMUTABLE");
    raw.set(name, text);
  });
  const files: GuestRecoveryFiles = {
    async listAttempts() { return raw.size ? [adoptionId] : []; },
    async read(_id, name) { return raw.get(name) ?? null; },
    create,
  };
  const session = {
    identity: { userId: targetAccountId, displayName: "", email: null },
    accessToken: "local-access", refreshToken: "local-refresh",
    expiresAt: "2026-11-29T00:00:00Z",
  };
  let verified = false;
  deps.guest.mockResolvedValue({ kind: "GUEST", localId: sourceGuestLocalId });
  deps.uuid.mockReturnValue(adoptionId);
  deps.files.mockReturnValue(files);
  deps.read.mockImplementation(async () => verified ? { status: "SESSION", session } : { status: "ABSENT" });
  deps.store.mockImplementation(async () => {
    expect(raw.has("prepared")).toBe(true);
    verified = true;
  });
  const draft = await readGuestCapturePreparation(source.preparation);
  const preflight = { ...expected, resources: { trips: 1, people: 1, items: 1, files: 1, fileBytes: 10, liveDrafts: 0 } };
  const freezeGuard = vi.fn(async () => {
    if (raw.has("publish-requested")) throw Error("FROZEN_SOURCE_ALREADY_HELD");
  });
  const release = vi.fn(async () => {});
  deps.freeze.mockResolvedValue({
    preparation: source.preparation, prepublishQualification: { qualifyPartition: async () => draft.expected },
    preflight, assertCurrent: freezeGuard, resumeGuestBeforePublication: release,
  });
  const planSha256 = "c".repeat(64);
  const receipt = {
    outcome: "PUBLISHED", planSha256, receiptId: randomUUID(), receiptSha256: "d".repeat(64),
  };
  const publish = vi.fn<() => Promise<typeof receipt>>(async () => {
    expect(raw.has("publish-requested")).toBe(true);
    expect(verified).toBe(true);
    throw Error("OUTCOME_UNKNOWN");
  });
  const status = vi.fn(async () => ({ ...expected, status: "PUBLISHED", receipt }));
  const ensureProfile = vi.fn(async () => { expect(verified).toBe(true); });
  const pre = vi.fn(async () => {
    expect(verified).toBe(true);
    return {};
  });
  const stage = vi.fn(async () => ({ planSha256 }));
  const cancel = vi.fn(async () => "CANCELLED");
  deps.cancellation.mockResolvedValue({ cancel });
  deps.transport.mockReturnValue({
    targetReads: { account: async () => verified ? targetAccountId : "", ensureProfile },
    v2: { preflight: pre, stage, publish, status, receipt: async () => receipt },
  });
  const refreshGuestHold = vi.fn(async () => {});
  const attempt = await prepareGuestInertCaptureAdoption(session, targetAccountId,
    getAccountGeneration(), new AbortController().signal, {
      async readOriginalBinding() { return existing ? binding : null; },
      refreshGuestHold,
    });
  return { attempt, session, binding, receipt, raw, publish, status, pre, stage, freezeGuard, release, cancel,
    ensureProfile, refreshGuestHold, create, preparation: source.preparation };
}

it("returns from a never-durable first panel attempt using only its existing provisional credential", async () => {
  const f = await setup(false);
  await f.attempt.cancel();
  expect(f.raw.size).toBe(0);
  expect(deps.freeze).not.toHaveBeenCalled();
  expect(deps.store).not.toHaveBeenCalled();
  expect(deps.revoke).toHaveBeenCalledExactlyOnceWith(f.session.accessToken, expect.anything());
  expect(f.cancel).not.toHaveBeenCalled();
  expect(f.attempt.canCancel).toBe(false);
});

it("retries the same credential write before any preflight can be dispatched", async () => {
  const f = await setup(false);
  deps.store.mockRejectedValueOnce(Error("CREDENTIAL_SLOT_WRITE_UNCONFIRMED"));
  await expect(f.attempt.publish()).rejects.toThrow("CREDENTIAL_SLOT_WRITE_UNCONFIRMED");
  expect(f.pre).not.toHaveBeenCalled();
  deps.read.mockResolvedValueOnce({ status: "PENDING_WRITE" });
  await expect(f.attempt.publish()).rejects.toThrow("OUTCOME_UNKNOWN");
  expect(deps.store).toHaveBeenCalledTimes(2);
  expect(deps.store).toHaveBeenLastCalledWith(f.binding, f.session);
  expect(f.pre).toHaveBeenCalledOnce();
  expect(f.raw.has("publish-requested")).toBe(true);
});
it("ensures the verified target profile before dispatching a fresh adoption", async () => {
  const f = await setup(false);
  f.ensureProfile.mockRejectedValueOnce(Error("ACCOUNT_PROFILE_UNAVAILABLE"));
  await expect(f.attempt.publish()).rejects.toThrow("ACCOUNT_PROFILE_UNAVAILABLE");
  expect(f.raw.has("prepared")).toBe(true);
  expect(f.raw.has("preflight-requested")).toBe(false);
  expect(f.raw.has("publish-requested")).toBe(false);
  expect(f.pre).not.toHaveBeenCalled();
  expect(f.stage).not.toHaveBeenCalled();
  expect(f.publish).not.toHaveBeenCalled();

  f.publish.mockResolvedValueOnce(f.receipt);
  await expect(f.attempt.publish()).resolves.toEqual(f.receipt);
  expect(f.ensureProfile).toHaveBeenCalledTimes(2);
  expect(f.ensureProfile.mock.invocationCallOrder[1]).toBeLessThan(f.pre.mock.invocationCallOrder[0]);
  await expect(f.attempt.publish()).resolves.toEqual(f.receipt);
  expect(f.ensureProfile).toHaveBeenCalledTimes(2);
  expect(f.status).toHaveBeenCalledOnce();
  expect(f.publish).toHaveBeenCalledOnce();
});

it("reads back the same publication on a Session retry after the first receipt", async () => {
  const f = await setup(false);
  f.publish.mockResolvedValueOnce(f.receipt);
  await expect(f.attempt.publish()).resolves.toEqual(f.receipt);
  expect(f.attempt.canCancel).toBe(false);
  await expect(f.attempt.publish()).resolves.toEqual(f.receipt);
  expect(f.pre).toHaveBeenCalledOnce();
  expect(f.publish).toHaveBeenCalledOnce();
  expect(f.status).toHaveBeenCalledOnce();
});
it("reuses the exact prepared attempt and never republishes after the durable original marker", async () => {
  const f = await setup(true);
  await expect(f.attempt.publish()).rejects.toThrow("OUTCOME_UNKNOWN");
  await expect(f.attempt.publish()).resolves.toEqual(f.receipt);
  expect(deps.uuid).not.toHaveBeenCalled();
  expect(deps.freeze).toHaveBeenCalledExactlyOnceWith({
    adoptionId: f.binding.adoptionId, targetAccountId: f.binding.targetAccountId,
  }, f.preparation);
  expect(deps.store).toHaveBeenCalledOnce();
  expect(f.pre).toHaveBeenCalledOnce();
  expect(f.stage).toHaveBeenCalledOnce();
  expect(f.publish).toHaveBeenCalledOnce();
  expect(f.status).toHaveBeenCalledOnce();
  expect(f.attempt.canCancel).toBe(false);
});

it("does not release the held editor when cancellation loses to publication", async () => {
  const f = await setup(true);
  await expect(f.attempt.publish()).rejects.toThrow("OUTCOME_UNKNOWN");
  f.cancel.mockResolvedValueOnce("PUBLISHED");
  await expect(f.attempt.cancel()).rejects.toThrow("PUBLICATION_WON");
  expect(f.refreshGuestHold).not.toHaveBeenCalled();
  expect(f.release).not.toHaveBeenCalled();
  expect(f.raw.has("publish-requested")).toBe(true);
});

it("refreshes the owning hold before releasing editor freezes after confirmed cancellation", async () => {
  const f = await setup(true);
  await expect(f.attempt.publish()).rejects.toThrow("OUTCOME_UNKNOWN");
  await f.attempt.cancel();
  expect(f.cancel).toHaveBeenCalledOnce();
  expect(f.refreshGuestHold).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
  expect(f.refreshGuestHold.mock.invocationCallOrder[0]).toBeLessThan(f.release.mock.invocationCallOrder[0]);
  expect(f.attempt.canCancel).toBe(false);
});

it("allows the exact never-durable cleanup after a failed local prepare", async () => {
  const f = await setup(false);
  f.create.mockImplementationOnce(async (_id, name, text) => { f.raw.set(name, text); })
    .mockRejectedValueOnce(Error("DISK_WRITE_REJECTED"));
  await expect(f.attempt.publish()).rejects.toThrow("DISK_WRITE_REJECTED");
  await f.attempt.cancel();
  expect([...f.raw.keys()]).toEqual(["preflight-local"]);
  expect(deps.revoke).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
  expect(f.cancel).not.toHaveBeenCalled();
});

it("discards a stale panel while its cancellation action is opening", async () => {
  const f = await setup(true);
  deps.cancellation.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    return { cancel: f.cancel };
  });
  await expect(f.attempt.cancel()).rejects.toThrow("Account changed");
  expect(f.cancel).not.toHaveBeenCalled();
  expect(f.release).not.toHaveBeenCalled();
});
