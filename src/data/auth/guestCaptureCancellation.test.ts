import { randomUUID } from "node:crypto";
import { validateGuestAdoptionReceiptV2 } from "@/domain/auth/guestAdoptionReceiptV2";
import type { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { afterEach, expect, it, vi } from "vitest";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import {
  cleanupGuestCaptureFixture, guestCaptureRecoveryFixture,
} from "./__fixtures__/guestCaptureRecoverySqlite";
import { createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import { createGuestCaptureCancellation } from "./guestCaptureCancellation";
import { canonicalGuestCapture, guestCaptureDigest, readGuestCapturePreparation } from "./guestCapturePartition";
import { createGuestAdoptionRecovery, type GuestRecoveryFiles } from "./guestAdoptionRecovery";
import { hasGuestPublicationHold } from "./guestPublicationHold";

afterEach(cleanupGuestCaptureFixture);
type V2 = ReturnType<typeof createGuestAdoptionTransport>["v2"];

async function setup(marked = false, unstarted = false) {
  const f = await guestCaptureRecoveryFixture();
  const { sourceGuestLocalId, targetAccountId, adoptionId, inventorySha256 } = f.preparation;
  const binding = { sourceGuestLocalId, targetAccountId, adoptionId };
  const expected = { ...binding, inventorySha256, contractVersion: 2 as const };
  const prepared = canonicalGuestCapture(f.preparation);
  const raw = new Map(unstarted ? [] : [["prepared", prepared]]);
  const files: GuestRecoveryFiles = {
    async listAttempts() { return [adoptionId]; },
    async read(_id, checkpoint) { return raw.get(checkpoint) ?? null; },
    async create(_id, checkpoint, data) {
      if (raw.has(checkpoint)) throw Error("IMMUTABLE");
      raw.set(checkpoint, data);
    },
  };
  const assertCurrent = vi.fn(async () => {});
  const qualifying = await readGuestCapturePreparation(f.preparation);
  const checkpoint = () => createGuestCaptureAdoptionCheckpoint({
    binding, files, assertCurrent, async qualifyPartition() { return qualifying.expected; },
  });
  if (unstarted) await checkpoint().prepare(f.preparation);
  const preparationSha256 = await guestCaptureDigest(prepared);
  const planSha256 = "c".repeat(64);
  if (marked) await checkpoint().beginPublication({ ...expected, planSha256 }, preparationSha256);
  const body = {
    ...expected,
    schemaId: "otr.auth.guest-adoption-receipt/2" as const,
    receiptId: randomUUID(),
    grantId: randomUUID(),
    policyVersion: "ISOLATED",
    recordedAt: "2026-11-29T00:00:00Z",
    outcome: "CANCELLED" as const,
    preparationSha256: marked ? preparationSha256 : null,
    planSha256: marked ? planSha256 : null,
  };
  const cancelled = { ...body, receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", body, tripCoreSha256Hex) };
  const status = vi.fn<V2["status"]>(async () => ({
    ...expected, status: "CANCELLED" as const, nextAction: "READ_CANCELLATION_RECEIPT" as const,
    receipt: { receiptId: cancelled.receiptId, receiptSha256: cancelled.receiptSha256 },
  }));
  const receipt = vi.fn<V2["receipt"]>(async () => cancelled);
  const cancel = vi.fn(async () => {
    expect(raw.has("cancel-requested")).toBe(true);
    return cancelled;
  });
  let revoked = false;
  const revoke = vi.fn(async () => { revoked = true; });
  const auth = vi.fn(async () => {});
  const closeUnstartedCredential = vi.fn(async () => {});
  const assertUnstartedCredentialClosedWithinGate = vi.fn(async () => {});
  const action = () => createGuestCaptureCancellation(checkpoint(), { status, receipt, cancel }, {
    assertCurrent, assertAuthorizedWithinGate: auth, revoke,
    closeUnstartedCredential, assertUnstartedCredentialClosedWithinGate,
    async assertRevokedWithinGate() { if (!revoked) throw Error("VERIFICATION_NOT_REVOKED"); },
  });
  const scan = () => createGuestAdoptionRecovery({
    scope: { kind: "GUEST", localId: sourceGuestLocalId, generation: 0 },
    files, assertGuest: assertCurrent,
  }).inspectPendingAttempts();
  return { raw, files, binding, expected, cancelled, checkpoint, action, cancel, status, receipt, revoke, auth, assertCurrent, scan,
    tripId: f.preparation.tripIds[0], closeUnstartedCredential, assertUnstartedCredentialClosedWithinGate };
}

it("writes the original cancellation before revoking the provisional Session and finalizes without discarding source", async () => {
  const f = await setup(true);
  expect(await f.action().cancel()).toBe("CANCELLED");
  expect(f.cancel).toHaveBeenCalledExactlyOnceWith(f.expected);
  expect(f.status).not.toHaveBeenCalled();
  expect(f.revoke).toHaveBeenCalledOnce();
  const local = await f.checkpoint().readLocalStatus();
  expect(local).toMatchObject({ cancelRequested: true, cancelled: true, cancellationReceipt: f.cancelled });
  expect(f.raw.has("prepared")).toBe(true);
  expect(f.raw.has("publish-requested")).toBe(true);
  expect(f.raw.has("capture-mapped")).toBe(false);
  expect(await f.action().reconcile()).toBe("CANCELLED");
  expect(f.revoke).toHaveBeenCalledOnce();
  await expect(f.scan()).resolves.toEqual({ legacy: [], capture: null });
  expect(hasGuestPublicationHold(f.binding.sourceGuestLocalId)).toBe(false);
});

it("recovers a lost cancel response after restart by original status/receipt and completes a failed credential revocation", async () => {
  const f = await setup();
  f.cancel.mockRejectedValueOnce(Error("CONNECTION_LOST"));
  f.status.mockResolvedValueOnce({
    ...f.expected, status: "IN_PROGRESS", nextAction: "QUERY_SERVER_STATUS",
  });
  await expect(f.action().cancel()).rejects.toThrow("CANCELLATION_OUTCOME_UNKNOWN");
  expect(f.raw.has("cancel-requested")).toBe(true);
  expect(f.raw.has("cancelled")).toBe(false);
  expect(f.revoke).not.toHaveBeenCalled();
  expect(hasGuestPublicationHold(f.binding.sourceGuestLocalId)).toBe(true);
  f.revoke.mockRejectedValueOnce(Error("REVOKE_UNCONFIRMED"));
  await expect(f.action().cancel()).rejects.toThrow("REVOKE_UNCONFIRMED");
  expect(f.cancel).toHaveBeenCalledOnce();
  expect(f.receipt).toHaveBeenCalledExactlyOnceWith({
    ...f.expected, receiptId: f.cancelled.receiptId, receiptSha256: f.cancelled.receiptSha256,
  });
  expect(f.raw.has("cancellation-receipt")).toBe(true);
  expect(f.raw.has("cancelled")).toBe(false);
  expect(await f.action().reconcile()).toBe("CANCELLED");
  expect(f.cancel).toHaveBeenCalledOnce();
  expect(f.receipt).toHaveBeenCalledOnce();
});

it("holds the original Guest source when the returned cancellation does not match the original staged plan", async () => {
  const f = await setup(true);
  const { receiptSha256: _original, ...original } = f.cancelled;
  const body = { ...original, planSha256: "d".repeat(64) };
  f.cancel.mockResolvedValueOnce({ ...body, receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", body, tripCoreSha256Hex) });
  await expect(f.action().cancel()).rejects.toThrow("CANCELLATION_CHECKPOINT_MISMATCH");
  expect(f.revoke).not.toHaveBeenCalled();
  expect(f.raw.has("cancellation-receipt")).toBe(false);
  expect(f.raw.has("cancelled")).toBe(false);
});

it("requires the scoped provisional credential before writing cancellation intent", async () => {
  const f = await setup();
  f.auth.mockRejectedValueOnce(Error("VERIFICATION_REQUIRED"));
  await expect(f.action().cancel()).rejects.toThrow("VERIFICATION_REQUIRED");
  expect(f.cancel).not.toHaveBeenCalled();
  expect(f.raw.has("cancel-requested")).toBe(false);
});

it("recovers PUBLISHED as the original winner without revoking the Session or sending cancel again", async () => {
  const f = await setup(true);
  const { receiptSha256: _cancelledHash, ...original } = f.cancelled;
  const createOperationId = randomUUID(), ownerPersonId = randomUUID(), sourceCreatorPersonId = randomUUID();
  const body = { ...original, outcome: "PUBLISHED" as const, executionSha256: "e".repeat(64),
    trips: [{
      tripId: f.tripId, createOperationId, ownerPersonId, sourceCreatorPersonId,
      personMappings: [{ sourcePersonId: sourceCreatorPersonId, targetPersonId: ownerPersonId }],
      ledgerSnapshotSha256: "f".repeat(64),
      operations: [{ queueId: createOperationId, operationId: createOperationId, kind: "TRIP_CREATE" as const,
        owningReceiptSha256: "a".repeat(64), domainReceiptId: null, sourceIntentSha256: null, mappedIntentSha256: null }],
    }],
  };
  const published = { ...body, receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", body, tripCoreSha256Hex) };
  f.cancel.mockRejectedValueOnce(Error("CANCEL_REFUSED"));
  f.status.mockResolvedValue({
    ...f.expected, status: "PUBLISHED", nextAction: "READ_PUBLICATION_RECEIPT",
    receipt: { receiptId: published.receiptId, receiptSha256: published.receiptSha256 },
  });
  f.receipt.mockResolvedValue(await validateGuestAdoptionReceiptV2(published, f.expected, tripCoreSha256Hex));
  expect(await f.action().cancel()).toBe("PUBLISHED");
  expect(await f.action().reconcile()).toBe("PUBLISHED");
  await expect(f.scan()).resolves.toEqual({
    legacy: [], capture: { binding: f.binding, publicationRequested: true, cancelRequested: true, canCancelLocally: false },
  });
  expect(hasGuestPublicationHold(f.binding.sourceGuestLocalId)).toBe(true);
  expect(f.cancel).toHaveBeenCalledOnce();
  expect(f.revoke).not.toHaveBeenCalled();
  expect(f.raw.has("cancellation-receipt")).toBe(false);
  expect(f.raw.has("cancelled")).toBe(false);
});

it("archives a provably new, never dispatched prepared attempt without needing a server grant or Session", async () => {
  const f = await setup(false, true);
  f.auth.mockRejectedValueOnce(Error("NO_PROVISIONAL_SESSION"));
  expect(await f.action().cancel()).toBe("CANCELLED");
  expect(f.closeUnstartedCredential).toHaveBeenCalledOnce();
  expect(f.assertUnstartedCredentialClosedWithinGate).toHaveBeenCalledOnce();
  expect(f.cancel).not.toHaveBeenCalled();
  expect(f.status).not.toHaveBeenCalled();
  expect(f.raw.has("cancellation-receipt")).toBe(false);
  expect(await f.checkpoint().readLocalStatus()).toMatchObject({
    localCancellation: true, canCancelLocally: true, cancelled: true,
  });
});

it("never closes a source locally after durable preflight dispatch intent", async () => {
  const f = await setup(false, true);
  await f.checkpoint().beginPreflight(async () => {});
  f.cancel.mockRejectedValueOnce(Error("NO_CONFIRMED_RESPONSE"));
  f.status.mockResolvedValueOnce({ ...f.expected, status: "NOT_FOUND", nextAction: "QUERY_SERVER_STATUS" });
  await expect(f.action().cancel()).rejects.toThrow("CANCELLATION_OUTCOME_UNKNOWN");
  expect(f.cancel).toHaveBeenCalledOnce();
  expect(f.closeUnstartedCredential).not.toHaveBeenCalled();
  expect(f.raw.has("cancelled")).toBe(false);
  expect(await f.checkpoint().readLocalStatus()).toMatchObject({
    localCancellation: false, canCancelLocally: false, cancelled: false,
  });
  await expect(f.checkpoint().beginPreflight(async () => {}))
    .rejects.toThrow("CANCELLATION_RECONCILIATION_REQUIRED");
});
