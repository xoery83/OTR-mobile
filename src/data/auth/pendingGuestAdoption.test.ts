import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { advanceAccountGeneration, getAccountGeneration } from "./accountGeneration";
import { readPendingGuestAdoption } from "./pendingGuestAdoption";
import { createAuthRepository } from "./authSessionRepository";
const prepared = vi.hoisted(() => ({ inspect: vi.fn(), resume: vi.fn(), capture: vi.fn(), reconcile: vi.fn(), openingCancellation: vi.fn(), prepareCapture: vi.fn() }));
vi.mock("./guestTripP1Adoption", () => ({ prepareGuestTripP1Adoption: prepared.resume }));
const m = vi.hoisted(() => ({ principal: vi.fn(), inspect: vi.fn(), record: vi.fn(), finish: vi.fn(), retire: vi.fn(), requestUnpublishedCancellation: vi.fn(), assertPreparedCancellationWithinGate: vi.fn(), read: vi.fn(), readUnstarted: vi.fn(), revoke: vi.fn(), frozen: vi.fn(), status: vi.fn(), receipt: vi.fn(), cancel: vi.fn() }));
vi.mock("./authRepository", () => ({ clearLocalSession: vi.fn(), readCommittedLocalPrincipal: m.principal, guestVerificationSession: { read: m.read, readUnstartedForCleanup: m.readUnstarted, revoke: m.revoke } }));
vi.mock("./guestAdoptionRecovery", () => ({ openGuestAdoptionRecovery: async () => ({ inspectPendingAttempts: async () => ({
  legacy: [...await m.inspect(), ...await prepared.inspect()],
  capture: prepared.capture(),
}), inspectPublicationRequests: m.inspect, recordServerCancellation: m.record, finishServerCancellation: m.finish,
  cancelBeforePublication: m.retire, requestUnpublishedCancellation: m.requestUnpublishedCancellation,
  assertPreparedCancellationWithinGate: m.assertPreparedCancellationWithinGate }) }));
vi.mock("./guestLocalWorkspace", () => ({ hasActiveGuestInventory: m.frozen }));
vi.mock("./guestAdoptionTransport", () => ({ createGuestAdoptionTransport: () => ({ status: m.status, receipt: m.receipt, cancel: m.cancel }) }));
vi.mock("./guestCaptureCancellation", () => ({
  async openGuestCaptureCancellation() {
    await prepared.openingCancellation();
    return { reconcile: prepared.reconcile };
  },
}));
vi.mock("./guestInertCaptureAdoption", () => ({
  prepareGuestInertCaptureAdoption: prepared.prepareCapture,
}));
beforeEach(() => { vi.resetAllMocks(); prepared.inspect.mockResolvedValue([]); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function fixture() {
  const preparation = { sourceGuestLocalId: randomUUID(), targetAccountId: randomUUID(), adoptionId: randomUUID(), inventorySha256: "a".repeat(64) };
  const session = { identity: { userId: preparation.targetAccountId, displayName: "", email: null }, accessToken: "unit", refreshToken: "unit", expiresAt: "2099-01-01T00:00:00Z" };
  const prior = { preparation, preparationSha256: "b".repeat(64) };
  m.principal.mockResolvedValue({ kind: "GUEST", localId: preparation.sourceGuestLocalId });
  m.inspect.mockResolvedValue([prior]);
  m.frozen.mockReturnValue(false);
  m.read.mockResolvedValue({ status: "SESSION", session });
  m.readUnstarted.mockResolvedValue({ status: "SESSION", session });
  m.revoke.mockResolvedValue(undefined);
  m.status.mockResolvedValue({ status: "IN_PROGRESS" });
  return { preparation, prior, session, signal: new AbortController().signal };
}
it("routes an original Capture request with a still-frozen source to Session recovery", async () => {
  const f = fixture();
  const { sourceGuestLocalId, targetAccountId, adoptionId } = f.preparation;
  const binding = { sourceGuestLocalId, targetAccountId, adoptionId };
  m.inspect.mockResolvedValue([]);
  prepared.capture.mockReturnValue({ binding, publicationRequested: true });
  m.frozen.mockReturnValue(true);
  const pending = await readPendingGuestAdoption(f.signal);
  expect(pending).toEqual({
    session: f.session, generation: getAccountGeneration(), signal: f.signal, resumePublishedCapture: true,
  });
  expect(m.read).toHaveBeenCalledWith(binding);
  expect(prepared.resume).not.toHaveBeenCalled();
  expect(m.status).not.toHaveBeenCalled();
  expect(m.cancel).not.toHaveBeenCalled();
});
it("reconciles the saved v2 cancellation on restart without any new legacy send", async () => {
  const f = fixture();
  const { sourceGuestLocalId, targetAccountId, adoptionId } = f.preparation;
  const binding = { sourceGuestLocalId, targetAccountId, adoptionId };
  m.inspect.mockResolvedValue([]);
  prepared.capture.mockReturnValue({ binding, cancelRequested: true, publicationRequested: false });
  prepared.reconcile.mockRejectedValueOnce(Error("V2_UNKNOWN")).mockResolvedValueOnce("CANCELLED");
  await expect(readPendingGuestAdoption(f.signal)).rejects.toThrow("V2_UNKNOWN");
  await expect(readPendingGuestAdoption(f.signal)).resolves.toBeNull();
  expect(prepared.reconcile).toHaveBeenCalledTimes(2);
  expect(m.cancel).not.toHaveBeenCalled();
  expect(m.revoke).not.toHaveBeenCalled();
});
it("does not reconcile a cancellation after the reader's generation changes", async () => {
  const f = fixture();
  const { sourceGuestLocalId, targetAccountId, adoptionId } = f.preparation;
  m.inspect.mockResolvedValue([]);
  prepared.capture.mockReturnValue({
    binding: { sourceGuestLocalId, targetAccountId, adoptionId },
    cancelRequested: true, publicationRequested: false,
  });
  prepared.openingCancellation.mockImplementationOnce(async () => advanceAccountGeneration());
  await expect(readPendingGuestAdoption(f.signal)).rejects.toThrow("Account changed");
  expect(prepared.reconcile).not.toHaveBeenCalled();
});
it("opens an existing inert Capture preparation without publishing on mount", async () => {
  const f = fixture();
  const { sourceGuestLocalId, targetAccountId, adoptionId } = f.preparation;
  m.inspect.mockResolvedValue([]);
  prepared.capture.mockReturnValue({
    binding: { sourceGuestLocalId, targetAccountId, adoptionId },
    publicationRequested: false, cancelRequested: false,
  });
  const attempt = { targetAccountId, canCancel: true, publish: vi.fn(), cancel: vi.fn() };
  prepared.prepareCapture.mockResolvedValue(attempt);
  await expect(readPendingGuestAdoption(f.signal)).resolves.toMatchObject({ attempt, session: f.session });
  expect(prepared.prepareCapture).toHaveBeenCalledExactlyOnceWith(
    f.session, targetAccountId, getAccountGeneration(), f.signal,
  );
  expect(attempt.publish).not.toHaveBeenCalled();
  expect(prepared.resume).not.toHaveBeenCalled();
});
it("lets normal sign-in resume a never-dispatched preparation after an older closed credential", async () => {
  const f = fixture();
  const { sourceGuestLocalId, targetAccountId, adoptionId } = f.preparation;
  m.inspect.mockResolvedValue([]);
  prepared.capture.mockReturnValue({
    binding: { sourceGuestLocalId, targetAccountId, adoptionId },
    publicationRequested: false, cancelRequested: false, canCancelLocally: true,
  });
  m.readUnstarted.mockResolvedValue({ status: "ABSENT" });
  await expect(readPendingGuestAdoption(f.signal)).resolves.toBeNull();
  expect(m.read).not.toHaveBeenCalled();
  expect(prepared.prepareCapture).not.toHaveBeenCalled();
});
it("reads the original target/attempt after restart without preflight or publication", async () => {
  const f = fixture();
  const pending = (await readPendingGuestAdoption(f.signal))!;
  expect(pending.generation).toBe(getAccountGeneration());
  expect(pending.session).toBe(f.session);
  m.status.mockResolvedValue({ status: "IN_PROGRESS" });
  await expect(pending.attempt!.publish()).rejects.toThrow("AUTHORITATIVE_STATUS_REQUIRED");
  expect(m.cancel).not.toHaveBeenCalled();
  expect(m.receipt).not.toHaveBeenCalled();
});
it("restores a PREPARED attempt with its original ID without submitting on mount", async () => {
  const f = fixture(), attempt = { publish: vi.fn(), cancel: vi.fn(), canCancel: true };
  m.inspect.mockResolvedValue([]);
  prepared.inspect.mockResolvedValue([{ ...f.prior, nextAction: "RESUME_PREFLIGHT" }]);
  prepared.resume.mockResolvedValue(attempt);
  const pending = (await readPendingGuestAdoption(f.signal))!;
  expect(pending.attempt).toBe(attempt);
  expect(pending.restartSignIn).toBe(true);
  expect(prepared.resume).toHaveBeenCalledWith(f.session, f.preparation.targetAccountId, getAccountGeneration(), f.signal, { adoptionId: f.preparation.adoptionId, cancel: expect.any(Function) });
  expect(attempt.publish).not.toHaveBeenCalled();
  expect(m.status).not.toHaveBeenCalled();
});
it("records a prepared cancellation before revoking and resumes it after a cold launch", async () => {
  const f = fixture();
  const original = { ...f.prior, nextAction: "RESUME_PREFLIGHT" };
  m.inspect.mockResolvedValue([original]);
  m.status.mockResolvedValue({ status: "NOT_FOUND" });
  m.revoke.mockRejectedValueOnce(Error("REVOCATION_UNKNOWN"));
  prepared.resume.mockImplementation(async (_session, _target, _generation, _signal, recovery) => ({
    cancel: recovery.cancel,
  }));
  const pending = (await readPendingGuestAdoption(f.signal))!;
  await expect(pending.attempt!.cancel()).rejects.toThrow("REVOCATION_UNKNOWN");
  expect(m.requestUnpublishedCancellation).toHaveBeenCalledExactlyOnceWith(
    f.preparation.adoptionId, f.preparation.targetAccountId,
  );
  expect(m.requestUnpublishedCancellation.mock.invocationCallOrder[0])
    .toBeLessThan(m.revoke.mock.invocationCallOrder[0]);
  expect(m.finish).not.toHaveBeenCalled();
  m.inspect.mockResolvedValue([{ ...original, preparedCancellationRequested: true }]);
  await expect(readPendingGuestAdoption(f.signal)).resolves.toBeNull();
  expect(m.finish).toHaveBeenCalledOnce();
  expect(m.status).toHaveBeenCalledOnce();
  expect(m.cancel).not.toHaveBeenCalled();
});
it.each(["ABSENT", "REVOKED"])("releases a never-submitted legacy preparation with closed verification: %s", async (status) => {
  const f = fixture();
  m.inspect.mockResolvedValue([{ ...f.prior, nextAction: "RESUME_PREFLIGHT" }]);
  m.readUnstarted.mockResolvedValue({ status });
  await expect(readPendingGuestAdoption(f.signal)).resolves.toBeNull();
  expect(m.retire).toHaveBeenCalledExactlyOnceWith(
    f.preparation.adoptionId, f.preparation.targetAccountId, { requireClosedCredential: true },
  );
  expect(prepared.resume).not.toHaveBeenCalled();
  expect(m.status).not.toHaveBeenCalled();
  expect(m.revoke).not.toHaveBeenCalled();
});
it("finishes a legacy credential write interrupted before the credential slot was saved", async () => {
  const f = fixture();
  m.inspect.mockResolvedValue([{ ...f.prior, nextAction: "RESUME_PREFLIGHT" }]);
  m.readUnstarted.mockResolvedValue({ status: "PENDING_WRITE" });
  m.revoke.mockImplementation(async (_binding, _revoke, _refresh, assertNeverDispatched) => {
    await assertNeverDispatched();
  });
  await expect(readPendingGuestAdoption(f.signal)).resolves.toBeNull();
  expect(m.assertPreparedCancellationWithinGate).toHaveBeenCalledExactlyOnceWith(
    f.preparation.adoptionId, f.preparation.targetAccountId,
  );
  expect(m.requestUnpublishedCancellation.mock.invocationCallOrder[0])
    .toBeLessThan(m.assertPreparedCancellationWithinGate.mock.invocationCallOrder[0]);
  expect(m.finish).toHaveBeenCalledOnce();
  expect(m.status).not.toHaveBeenCalled();
});
it.each(["foreign-session", "multiple-attempts", "publication-and-prepared"])("refuses unsafe prepared recovery: %s", async (mode) => {
  const f = fixture();
  const legacyPrepared = { ...f.prior, nextAction: "RESUME_PREFLIGHT" };
  m.inspect.mockResolvedValue(mode === "publication-and-prepared" ? [f.prior] : []);
  prepared.inspect.mockResolvedValue(mode === "multiple-attempts" ? [legacyPrepared, legacyPrepared] : [legacyPrepared]);
  if (mode === "foreign-session") m.readUnstarted.mockResolvedValue({ status: "SESSION", session: { ...f.session, identity: { ...f.session.identity, userId: randomUUID() } } });
  await expect(readPendingGuestAdoption(f.signal)).rejects.toThrow();
  expect(prepared.resume).not.toHaveBeenCalled();
  expect(m.revoke).not.toHaveBeenCalled();
});
it("does not release or revoke on unresolved cancellation; records server proof before revoking", async () => {
  const f = fixture(), pending = (await readPendingGuestAdoption(f.signal))!;
  m.cancel.mockRejectedValueOnce(Error("UNRESOLVED"));
  await expect(pending.attempt!.cancel()).rejects.toThrow("UNRESOLVED");
  expect(m.record).not.toHaveBeenCalled();
  expect(m.revoke).not.toHaveBeenCalled();
  const receipt = { outcome: "CANCELLED" };
  m.cancel.mockResolvedValue(receipt);
  await pending.attempt!.cancel();
  expect(m.record).toHaveBeenCalledWith(f.preparation.adoptionId, f.preparation.targetAccountId, receipt);
  expect(m.record.mock.invocationCallOrder[0]).toBeLessThan(m.revoke.mock.invocationCallOrder[0]);
  expect(m.revoke.mock.invocationCallOrder[0]).toBeLessThan(m.finish.mock.invocationCallOrder[0]);
});
it.each(["QUERY_SERVER_STATUS", "RESUME_PREFLIGHT"])(
  "recovers a lost v1 cancellation receipt through the original attempt: %s",
  async (nextAction) => {
    const f = fixture();
    m.inspect.mockResolvedValue([{ ...f.prior, nextAction }]);
    prepared.resume.mockImplementation(async (_session, _target, _generation, _signal, recovery) => ({
      cancel: recovery.cancel,
    }));
    const pointer = { receiptId: randomUUID(), receiptSha256: "c".repeat(64) };
    const expected = { contractVersion: 1, ...f.preparation };
    const receipt = { ...expected, ...pointer, outcome: "CANCELLED" };
    m.status.mockResolvedValue({ status: "CANCELLED", receipt: pointer });
    m.receipt.mockResolvedValue(receipt);
    m.cancel.mockRejectedValue(Error("GUEST_ADOPTION_CLOSED"));

    const pending = (await readPendingGuestAdoption(f.signal))!;
    await pending.attempt!.cancel();

    expect(m.status).toHaveBeenCalledExactlyOnceWith(expected);
    expect(m.receipt).toHaveBeenCalledExactlyOnceWith({ ...expected, ...pointer });
    expect(m.cancel).not.toHaveBeenCalled();
    expect(m.record).toHaveBeenCalledExactlyOnceWith(
      f.preparation.adoptionId, f.preparation.targetAccountId, receipt,
    );
    expect(m.record.mock.invocationCallOrder[0]).toBeLessThan(m.revoke.mock.invocationCallOrder[0]);
    expect(m.finish).toHaveBeenCalledOnce();
  },
);
it("does not cancel or release a legacy attempt whose original status is published", async () => {
  const f = fixture();
  m.status.mockResolvedValue({ status: "PUBLISHED" });
  const pending = (await readPendingGuestAdoption(f.signal))!;
  await expect(pending.attempt!.cancel()).rejects.toThrow("AUTHORITATIVE_STATUS_REQUIRED");
  expect(m.cancel).not.toHaveBeenCalled();
  expect(m.record).not.toHaveBeenCalled();
  expect(m.revoke).not.toHaveBeenCalled();
});
it("resumes recorded cancellation after revocation UNKNOWN without another server mutation", async () => {
  const f = fixture();
  m.inspect.mockResolvedValue([{ ...f.prior, cancellationReceipt: {} }]);
  m.revoke.mockRejectedValueOnce(Error("UNKNOWN"));
  await expect(readPendingGuestAdoption(f.signal)).rejects.toThrow("UNKNOWN");
  expect(m.finish).not.toHaveBeenCalled();
  expect(await readPendingGuestAdoption(f.signal)).toBeNull();
  expect(m.cancel).not.toHaveBeenCalled();
  expect(m.read).not.toHaveBeenCalled();
  expect(m.finish).toHaveBeenCalledOnce();
});
it.each(["duplicates", "live-freeze", "foreign-session", "aborted"])("retains source for %s", async (mode) => {
  const f = fixture();
  if (mode === "duplicates") m.inspect.mockResolvedValue([f.prior, f.prior]);
  if (mode === "live-freeze") m.frozen.mockReturnValue(true);
  if (mode === "foreign-session") m.read.mockResolvedValue({ status: "SESSION", session: { ...f.session, identity: { ...f.session.identity, userId: randomUUID() } } });
  const signal = mode === "aborted" ? AbortSignal.abort() : f.signal;
  await expect(readPendingGuestAdoption(signal)).rejects.toThrow();
  expect(m.record).not.toHaveBeenCalled();
  expect(m.revoke).not.toHaveBeenCalled();
});

it.each(["refresh-and-logout-unknown", "bad-jwt", "invalid-refresh", "foreign-user", "foreign-subject"])("uses the normal Provider adapter for expired cancellation: %s", async (mode) => {
  const f = fixture(), p = f.preparation;
  m.inspect.mockResolvedValue([{ ...f.prior, cancellationReceipt: {} }]);
  const entries = new Map<string, string>([["otr.mobile.launch.v1", JSON.stringify({ version: 1, kind: "GUEST", localId: p.sourceGuestLocalId })]]);
  const repository = createAuthRepository({ getItem: async (k) => entries.get(k) ?? null, setItem: async (k, v) => { entries.set(k, v); }, deleteItem: async (k) => { entries.delete(k); } });
  const binding = { adoptionId: p.adoptionId, sourceGuestLocalId: p.sourceGuestLocalId, targetAccountId: p.targetAccountId };
  const jwt = `e30.${btoa(JSON.stringify({ sub: p.targetAccountId }))}.unit`;
  await repository.guestVerification.store(binding, { ...f.session, accessToken: jwt, expiresAt: "2020-01-01T00:00:00Z" });
  m.revoke.mockImplementation(repository.guestVerification.revoke);
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_URL", "https://tuqigdxrvrerfewsxqgm.supabase.co");
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY", "unit-public-key");
  let refreshes = 0, logouts = 0;
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (String(url).includes("grant_type=refresh_token")) {
      refreshes++;
      if (mode === "bad-jwt" || mode === "invalid-refresh") return Response.json({ error_code: mode === "bad-jwt" ? "bad_jwt" : "refresh_token_not_found" }, { status: 400 });
      return Response.json({ access_token: mode === "foreign-subject" ? `e30.${btoa(JSON.stringify({ sub: randomUUID() }))}.unit` : jwt + "-new", refresh_token: "unit-rotated", expires_in: 3600, user: { id: mode === "foreign-user" ? randomUUID() : p.targetAccountId } });
    }
    expect(String(url)).toContain("/logout?scope=local");
    expect(init.headers.Authorization).toBe("Bearer " + jwt + "-new");
    return ++logouts === 1 ? Response.json({}, { status: 500 }) : new Response(null, { status: 204 });
  }));
  if (mode === "invalid-refresh") {
    expect(await readPendingGuestAdoption(f.signal)).toBeNull();
    expect((await repository.guestVerification.read(binding)).status).toBe("REVOKED");
    expect(logouts).toBe(0);
  } else {
    await expect(readPendingGuestAdoption(f.signal)).rejects.toThrow();
    expect((await repository.guestVerification.read(binding)).status).toBe("REVOCATION_PENDING");
    expect(m.finish).not.toHaveBeenCalled();
    if (mode !== "refresh-and-logout-unknown") {
      expect(logouts).toBe(0);
      expect(JSON.parse(entries.get(`otr.mobile.session.v2.${p.targetAccountId}`)!).accessToken).toBe(jwt);
    }
    if (mode === "refresh-and-logout-unknown") {
      expect(await readPendingGuestAdoption(f.signal)).toBeNull();
      expect((await repository.guestVerification.read(binding)).status).toBe("REVOKED");
      expect(refreshes).toBe(1);
      expect(logouts).toBe(2);
    }
  }
  expect(await repository.readCommittedLocalPrincipal()).toEqual({ kind: "GUEST", localId: p.sourceGuestLocalId });
});

it("persists prepared cancellation before credential UNKNOWN and resumes after restart", async () => {
  const f = fixture();
  m.inspect.mockResolvedValue([]);
  prepared.inspect.mockResolvedValue([{ ...f.prior, nextAction: "RESUME_PREFLIGHT" }]);
  prepared.resume.mockImplementation(async (_session, _target, _generation, _signal, recovery) => ({ cancel: recovery.cancel }));
  const pending = (await readPendingGuestAdoption(f.signal))!;
  const receipt = { outcome: "CANCELLED" };
  m.cancel.mockResolvedValue(receipt);
  m.revoke.mockRejectedValueOnce(Error("LOGOUT_UNKNOWN"));
  await expect(pending.attempt!.cancel()).rejects.toThrow("LOGOUT_UNKNOWN");
  expect(m.record).toHaveBeenCalledWith(f.preparation.adoptionId, f.preparation.targetAccountId, receipt);
  expect(m.record.mock.invocationCallOrder[0]).toBeLessThan(m.revoke.mock.invocationCallOrder[0]);
  prepared.inspect.mockResolvedValue([{ ...f.prior, nextAction: "RESUME_PREFLIGHT", cancellationReceipt: receipt }]);
  m.read.mockResolvedValue({ status: "REVOCATION_PENDING" });
  await expect(readPendingGuestAdoption(f.signal)).resolves.toBeNull();
  expect(m.cancel).toHaveBeenCalledOnce();
  expect(m.finish).toHaveBeenCalledOnce();
});
