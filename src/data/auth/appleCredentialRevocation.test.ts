import { expect, it, vi } from "vitest";
import { ApiClientError } from "@/data/api/client";
import type { LocalSession } from "@/domain/auth/localSession";
import { advanceAccountGeneration, getAccountGeneration } from "./accountGeneration";
import { observeAppleCredentialRevocation } from "./appleCredentialRevocation";
import { SupabaseDevAuthError } from "./devSupabaseAuth";
import type { sessionAccessToken } from "./sessionAccessToken";

const credentialState = { REVOKED: 0, AUTHORIZED: 1, NOT_FOUND: 2, TRANSFERRED: 3 } as const;

function fixture(signInMethod: LocalSession["signInMethod"] = "apple") {
  const revoke = vi.fn();
  const remove = vi.fn();
  const getCredentialStateAsync = vi.fn(async () => credentialState.REVOKED as 0 | 1 | 2 | 3);
  const readAppleSubject = vi.fn(async () => "apple-subject" as string | null);
  const sdk = {
    addRevokeListener: vi.fn((_verify: () => void) => ({ remove })),
    getCredentialStateAsync,
    AppleAuthenticationCredentialState: credentialState,
  };
  let activeToken = "session-a";
  const accessToken = vi.fn<typeof sessionAccessToken>(async () => ({ userId: "account-a", token: activeToken }));
  const start = () => observeAppleCredentialRevocation(revoke, () => ({ remove }), {
    loadApple: () => sdk,
    readSession: async () => ({
      signInMethod, identity: { userId: "account-a", displayName: "Fixture", email: null }, accessToken: activeToken,
      refreshToken: "fixture-refresh", expiresAt: null,
    }),
    accessToken,
    readAppleSubject,
  });
  return { replaceToken: (token: string) => { activeToken = token; }, revoke, remove, getCredentialStateAsync, readAppleSubject, accessToken, sdk, start };
}

it("clears only the exact account and session after Apple confirms revocation", async () => {
  const f = fixture();
  const stop = f.start();
  await vi.waitFor(() => expect(f.revoke).toHaveBeenCalledExactlyOnceWith({
    accountId: "account-a", accessToken: "session-a", generation: getAccountGeneration(),
  }));
  expect(f.readAppleSubject).toHaveBeenCalledWith("session-a", "account-a", { signal: expect.anything() });
  expect(f.getCredentialStateAsync).toHaveBeenCalledExactlyOnceWith("apple-subject");
  stop?.();
  expect(f.remove).toHaveBeenCalledTimes(2);
});

it.each([credentialState.AUTHORIZED, credentialState.NOT_FOUND, credentialState.TRANSFERRED])(
  "retains the session for credential state %s",
  async (state) => {
    const f = fixture();
    f.getCredentialStateAsync.mockResolvedValueOnce(state);
    const stop = f.start();
    await vi.waitFor(() => expect(f.getCredentialStateAsync).toHaveBeenCalled());
    expect(f.revoke).not.toHaveBeenCalled();
    stop?.();
  },
);

it.each(["google", "email"] as const)("does not read Apple identity for a %s session", async (method) => {
  const f = fixture(method);
  const stop = f.start();
  await Promise.resolve();
  expect(f.readAppleSubject).not.toHaveBeenCalled();
  expect(f.revoke).not.toHaveBeenCalled();
  stop?.();
});

it("ignores an Apple reply that arrives after an account switch", async () => {
  const f = fixture();
  let resolve!: (state: 0) => void;
  f.getCredentialStateAsync.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const stop = f.start();
  await vi.waitFor(() => expect(f.getCredentialStateAsync).toHaveBeenCalled());
  advanceAccountGeneration();
  resolve(credentialState.REVOKED);
  await Promise.resolve();
  expect(f.revoke).not.toHaveBeenCalled();
  stop?.();
});

it("retains the session if the identity lookup is offline", async () => {
  const f = fixture();
  f.readAppleSubject.mockRejectedValueOnce(new Error("offline"));
  const stop = f.start();
  await vi.waitFor(() => expect(f.readAppleSubject).toHaveBeenCalled());
  expect(f.getCredentialStateAsync).not.toHaveBeenCalled();
  expect(f.revoke).not.toHaveBeenCalled();
  stop?.();
});

it("clears a deleted Apple account when its subject is unavailable and the provider rejects refresh", async () => {
  const f = fixture();
  f.readAppleSubject.mockRejectedValueOnce(new SupabaseDevAuthError("Subject lookup failed", "temporary", 403));
  f.accessToken.mockResolvedValueOnce({ userId: "account-a", token: "session-a" });
  f.accessToken.mockRejectedValueOnce(new ApiClientError("Refresh rejected", "http", 401, "AUTH_REQUIRED", "provider_refresh_rejected"));
  const stop = f.start();
  await vi.waitFor(() => expect(f.revoke).toHaveBeenCalledExactlyOnceWith({
    accountId: "account-a", accessToken: "session-a", generation: getAccountGeneration(),
  }));
  expect(f.accessToken).toHaveBeenLastCalledWith({ expectedUserId: "account-a", forceRefresh: true, rejectedToken: "session-a" });
  expect(f.getCredentialStateAsync).not.toHaveBeenCalled();
  stop?.();
});

it("clears the exact Apple session when initial refresh is explicitly rejected", async () => {
  const f = fixture();
  f.accessToken.mockRejectedValueOnce(new ApiClientError("Refresh rejected", "http", 401, "AUTH_REQUIRED", "provider_refresh_rejected"));
  const stop = f.start();
  await vi.waitFor(() => expect(f.revoke).toHaveBeenCalledExactlyOnceWith({
    accountId: "account-a", accessToken: "session-a", generation: getAccountGeneration(),
  }));
  expect(f.readAppleSubject).not.toHaveBeenCalled();
  stop?.();
});

it("retains the Apple session when the rejected identity lookup cannot be verified", async () => {
  const f = fixture();
  f.readAppleSubject.mockRejectedValueOnce(new SupabaseDevAuthError("Subject lookup failed", "temporary", 401));
  f.accessToken.mockResolvedValueOnce({ userId: "account-a", token: "session-a" });
  f.accessToken.mockRejectedValueOnce(new ApiClientError("Refresh unavailable", "network", undefined, "AUTH_REFRESH_UNAVAILABLE"));
  const stop = f.start();
  await vi.waitFor(() => expect(f.accessToken).toHaveBeenCalledTimes(2));
  expect(f.getCredentialStateAsync).not.toHaveBeenCalled();
  expect(f.revoke).not.toHaveBeenCalled();
  stop?.();
});

it("checks Apple with the rotated token when Hosted Auth still accepts the session", async () => {
  const f = fixture();
  f.readAppleSubject.mockRejectedValueOnce(new SupabaseDevAuthError("Subject lookup failed", "temporary", 401));
  f.accessToken.mockResolvedValueOnce({ userId: "account-a", token: "session-a" });
  f.accessToken.mockResolvedValueOnce({ userId: "account-a", token: "refreshed-session" });
  f.getCredentialStateAsync.mockResolvedValueOnce(credentialState.AUTHORIZED);
  const stop = f.start();
  await vi.waitFor(() => expect(f.getCredentialStateAsync).toHaveBeenCalledOnce());
  expect(f.readAppleSubject).toHaveBeenLastCalledWith("refreshed-session", "account-a", { signal: expect.anything() });
  expect(f.revoke).not.toHaveBeenCalled();
  stop?.();
});

it("ignores a refresh rejection for an Apple account that is no longer active", async () => {
  const f = fixture();
  let reject!: (error: Error) => void;
  f.accessToken.mockReturnValueOnce(new Promise((_, rejectPromise) => { reject = rejectPromise; }));
  const stop = f.start();
  await vi.waitFor(() => expect(f.accessToken).toHaveBeenCalledOnce());
  advanceAccountGeneration();
  reject(new ApiClientError("Refresh rejected", "http", 401, "AUTH_REQUIRED", "provider_refresh_rejected"));
  await Promise.resolve();
  expect(f.revoke).not.toHaveBeenCalled();
  stop?.();
});

it("rechecks the same Apple identity after a simultaneous token rotation", async () => {
  const f = fixture();
  f.revoke.mockImplementationOnce(async () => {
    f.replaceToken("refreshed-session");
    throw new Error("AUTH_CONTEXT_CHANGED");
  });
  const stop = f.start();
  await vi.waitFor(() => expect(f.revoke).toHaveBeenCalledTimes(2));
  expect(f.readAppleSubject).toHaveBeenNthCalledWith(
    2, "refreshed-session", "account-a", { signal: expect.anything() },
  );
  expect(f.revoke).toHaveBeenLastCalledWith({
    accountId: "account-a", accessToken: "refreshed-session", generation: getAccountGeneration(),
  });
  stop?.();
});

it("coalesces an event arriving during the current credential lookup", async () => {
  const f = fixture();
  let resolve!: (state: 1) => void;
  f.getCredentialStateAsync.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const stop = f.start();
  await vi.waitFor(() => expect(f.getCredentialStateAsync).toHaveBeenCalled());
  const notify = f.sdk.addRevokeListener.mock.calls[0]?.[0];
  notify?.();
  notify?.();
  resolve(credentialState.AUTHORIZED);
  await vi.waitFor(() => expect(f.revoke).toHaveBeenCalledOnce());
  expect(f.getCredentialStateAsync).toHaveBeenCalledTimes(2);
  stop?.();
});
