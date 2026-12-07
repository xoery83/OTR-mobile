import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultAccountSwitchCoordinator } from "./defaultAccountSwitchCoordinator";
import { advanceAccountGeneration, getAccountGeneration } from "./accountGeneration";
import { ApiClientError } from "@/data/api/client";
import { SupabaseDevAuthError } from "./devSupabaseAuth";

const mocks = vi.hoisted(() => ({
  network: vi.fn(),
  token: vi.fn(),
  revoke: vi.fn(),
  clear: vi.fn(),
  pause: vi.fn(),
  restart: vi.fn(),
  prepare: vi.fn(),
  install: vi.fn(),
  release: vi.fn(),
  recordHistory: vi.fn().mockResolvedValue(undefined),
  session: {
    accessToken: "access-a",
    refreshToken: "refresh-a",
    expiresAt: null,
    identity: { userId: "A", displayName: "QA", email: null },
  },
}));
vi.mock("expo-network", () => ({ getNetworkStateAsync: mocks.network }));
vi.mock("./sessionAccessToken", () => ({ sessionAccessToken: mocks.token }));
vi.mock("./devSupabaseAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./devSupabaseAuth")>()),
  revokeSupabaseDevSession: mocks.revoke,
}));
vi.mock("./authRepository", () => ({
  clearLocalSession: mocks.clear,
  readLocalSession: async () => mocks.session,
  selectLocalAccount: vi.fn(),
  writeLocalSession: vi.fn(),
  prepareSessionInstall: mocks.prepare,
  recordSuccessfulSignIn: mocks.recordHistory,
}));
vi.mock("./accountLocalState", () => ({ adoptLegacyAccountState: vi.fn() }));
vi.mock("@/data/db/database", () => ({ openDatabase: vi.fn() }));
vi.mock("@/data/bootstrap/defaultBootstrapDependencies", () => ({
  pauseOperationalSync: mocks.pause,
  restartOperationalSync: mocks.restart,
  bootstrapActivatedAccount: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.network.mockResolvedValue({ isConnected: true, isInternetReachable: true });
  mocks.token.mockResolvedValue({ token: "fresh-own-session-token", userId: "A" });
  mocks.revoke.mockResolvedValue(undefined);
  mocks.prepare.mockResolvedValue({ install: mocks.install, release: mocks.release });
});

describe("normal Account logout composition", () => {
  it("refreshes only the captured Account and revokes remotely before removing local credentials", async () => {
    const coordinator = createDefaultAccountSwitchCoordinator({
      clearInMemoryState: vi.fn(),
    });
    await coordinator.logout();
    expect(mocks.token).toHaveBeenCalledWith({ expectedUserId: "A" });
    expect(mocks.revoke).toHaveBeenCalledWith("fresh-own-session-token");
    expect(mocks.revoke).toHaveBeenCalledBefore(mocks.clear);
    expect(mocks.clear).toHaveBeenCalledOnce();
  });
  it("does not revoke or clear when connectivity is unknown", async () => {
    mocks.network.mockResolvedValue({ isConnected: true, isInternetReachable: null });
    await expect(
      createDefaultAccountSwitchCoordinator({ clearInMemoryState: vi.fn() }).logout(),
    ).rejects.toThrow("LOGOUT_REQUIRES_ONLINE");
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
  });
  it("retains local access on an uncertain remote logout", async () => {
    mocks.revoke.mockRejectedValueOnce(new Error("unknown remote outcome"));
    await expect(
      createDefaultAccountSwitchCoordinator({ clearInMemoryState: vi.fn() }).logout(),
    ).rejects.toThrow("unknown remote outcome");
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.restart).toHaveBeenCalledOnce();
  });
  it("completes logout after a lost reply only when the provider confirms revocation", async () => {
    mocks.revoke.mockRejectedValueOnce(new SupabaseDevAuthError("Reply lost", "network"));
    mocks.token.mockResolvedValueOnce({ token: "fresh-own-session-token", userId: "A" })
      .mockRejectedValueOnce(new ApiClientError(
        "Authentication unavailable", "http", 401, "AUTH_REQUIRED", "provider_refresh_rejected",
      ));

    await createDefaultAccountSwitchCoordinator({ clearInMemoryState: vi.fn() }).logout();

    expect(mocks.revoke).toHaveBeenCalledOnce();
    expect(mocks.token).toHaveBeenNthCalledWith(2, {
      expectedUserId: "A", forceRefresh: true, rejectedToken: "fresh-own-session-token",
    });
    expect(mocks.token).toHaveBeenCalledBefore(mocks.clear);
    expect(mocks.clear).toHaveBeenCalledOnce();
  });

  it.each([
    undefined,
    new ApiClientError("No proof", "http", 401, "AUTH_REQUIRED"),
    new ApiClientError("Refresh unavailable", "network", undefined, "AUTH_REFRESH_UNAVAILABLE"),
  ])("keeps the local account if the lost reply cannot be confirmed", async (confirmationError) => {
    const lost = new SupabaseDevAuthError("Reply lost", "network");
    mocks.revoke.mockRejectedValueOnce(lost);
    if (confirmationError) {
      mocks.token.mockResolvedValueOnce({ token: "fresh-own-session-token", userId: "A" })
        .mockRejectedValueOnce(confirmationError);
    }

    await expect(createDefaultAccountSwitchCoordinator({ clearInMemoryState: vi.fn() }).logout())
      .rejects.toBe(lost);
    expect(mocks.revoke).toHaveBeenCalledOnce();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.restart).toHaveBeenCalledOnce();
  });

  it("does not confirm a lost logout after the Account generation changes", async () => {
    mocks.revoke.mockImplementationOnce(async () => {
      advanceAccountGeneration();
      throw new SupabaseDevAuthError("Reply lost", "network");
    });

    await expect(createDefaultAccountSwitchCoordinator({ clearInMemoryState: vi.fn() }).logout())
      .rejects.toThrow("Account changed");
    expect(mocks.token).toHaveBeenCalledOnce();
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it("allows explicit online logout after the server already rejected the refresh session", async () => {
    mocks.token.mockRejectedValueOnce(
      new ApiClientError("Rejected", "http", 401, "AUTH_REQUIRED"),
    );
    await createDefaultAccountSwitchCoordinator({ clearInMemoryState: vi.fn() }).logout();
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.clear).toHaveBeenCalledOnce();
  });
  it("does not send a late token after another Account generation takes over", async () => {
    mocks.token.mockImplementationOnce(async () => {
      advanceAccountGeneration();
      return { token: "late-token", userId: "A" };
    });
    await expect(
      createDefaultAccountSwitchCoordinator({ clearInMemoryState: vi.fn() }).logout(),
    ).rejects.toThrow("Account changed");
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
  });
});

it("wires the owning session preparation into normal activation", async () => {
  const clear = vi.fn();
  const signal = new AbortController().signal;
  await createDefaultAccountSwitchCoordinator({
    clearInMemoryState: clear,
  }).activateSession(mocks.session, undefined, signal);
  expect(mocks.prepare).toHaveBeenCalledWith(mocks.session, signal);
  expect(mocks.prepare).toHaveBeenCalledBefore(clear);
  expect(mocks.install).toHaveBeenCalledOnce();
  expect(mocks.release).toHaveBeenCalledOnce();
  expect(mocks.recordHistory).toHaveBeenCalledExactlyOnceWith(mocks.session, getAccountGeneration());
  expect(mocks.restart).toHaveBeenCalledBefore(mocks.recordHistory);
});

it.each(["preparation", "sync drain"] as const)(
  "aborting during %s releases preparation without advancing the account",
  async (stage) => {
    const generation = getAccountGeneration();
    const controller = new AbortController();
    const clear = vi.fn();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    if (stage === "preparation") {
      mocks.prepare.mockImplementationOnce(async () => {
        await wait;
        return { install: mocks.install, release: mocks.release };
      });
    } else {
      mocks.pause.mockImplementationOnce(() => wait);
    }
    const pending = createDefaultAccountSwitchCoordinator({
      clearInMemoryState: clear,
    }).activateSession(mocks.session, generation, controller.signal);
    await vi.waitFor(() =>
      expect(stage === "preparation" ? mocks.prepare : mocks.pause).toHaveBeenCalledOnce(),
    );
    controller.abort();
    release();
    await expect(pending).rejects.toThrow("AUTH_ACTIVATION_CANCELED");
    expect(mocks.prepare).toHaveBeenCalledWith(mocks.session, controller.signal);
    expect(getAccountGeneration()).toBe(generation);
    expect(mocks.install).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.recordHistory).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.pause).toHaveBeenCalledTimes(stage === "preparation" ? 0 : 1);
  },
);

it("does not start production Session preparation for a stale screen generation", async () => {
  const previousGeneration = getAccountGeneration();
  advanceAccountGeneration();
  const clear = vi.fn();
  await expect(createDefaultAccountSwitchCoordinator({ clearInMemoryState: clear })
    .activateSession(mocks.session, previousGeneration))
    .rejects.toThrow("account changed");
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.pause).not.toHaveBeenCalled();
  expect(clear).not.toHaveBeenCalled();
});
