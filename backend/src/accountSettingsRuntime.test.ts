import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedAccount } from "./authAccountQualification";
import { loadDevAccountSettingsRuntime } from "./accountSettingsRuntime";

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  stat: vi.fn(),
  readFile: vi.fn(),
  closeFile: vi.fn(),
  closeConnection: vi.fn(),
  profileRead: vi.fn(),
  contactRead: vi.fn(),
}));
vi.mock("node:fs/promises", () => ({ open: mocks.open }));
vi.mock("./privateAccountProfileSupabase", () => ({
  createPrivateAccountProfilePort: () => ({ read: mocks.profileRead }),
}));
vi.mock("./tripCoreV2PgConnection", () => ({
  createAccountContactEmailPgConnection: () => ({ close: mocks.closeConnection }),
}));
vi.mock("./accountContactEmailAuthority", () => ({
  createAccountContactEmailAuthority: () => ({ read: mocks.contactRead }),
}));

const env = {
  OTR_DEV_BACKEND_NETWORK_MODE: "host",
  OTR_DEV_SUPABASE_URL: "https://tuqigdxrvrerfewsxqgm.supabase.co",
};
const accountId = "8d629bf1-2325-4bd4-a72f-df698d40eacb";
const scopedProfile = { accountId, accessToken: "profile-fixture-token" };
const contactActor = { id: accountId } as AuthenticatedAccount;

describe("Account Settings host runtime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.open.mockResolvedValue({
      stat: mocks.stat,
      readFile: mocks.readFile,
      close: mocks.closeFile,
    });
    mocks.stat.mockResolvedValue({
      isFile: () => true,
      uid: 0,
      gid: 999,
      mode: 0o440,
      nlink: 1,
      size: 512,
    });
    mocks.readFile.mockResolvedValue(JSON.stringify({
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      accountIds: [accountId],
      privateProfile: true,
      contactEmail: {
        password: "db-password-fixture",
        ca: "ca-fixture",
        resendKey: "resend-fixture",
        from: "verify@example.test",
        verifierKeyHex: "06".repeat(32),
      },
    }));
  });

  afterEach(() => vi.useRealTimers());

  it("keeps the ports closed outside the Sydney host or when the mount is absent", async () => {
    await expect(loadDevAccountSettingsRuntime({ ...env, OTR_DEV_BACKEND_NETWORK_MODE: "bridge" }))
      .resolves.toBeUndefined();
    expect(mocks.open).not.toHaveBeenCalled();
    mocks.open.mockRejectedValueOnce(Object.assign(new Error(), { code: "ENOENT" }));
    await expect(loadDevAccountSettingsRuntime(env)).resolves.toBeUndefined();
  });

  it("rejects an unreadable mount without disclosing any configuration", async () => {
    mocks.stat.mockResolvedValueOnce({ isFile: () => true, uid: 0, gid: 999, mode: 0o644 });
    await expect(loadDevAccountSettingsRuntime(env)).rejects.toThrow("ACCOUNT_SETTINGS_RUNTIME_UNAVAILABLE");
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.closeFile).toHaveBeenCalledOnce();
  });

  it("checks exact Account scope before dispatch and retires the connection at expiry", async () => {
    const runtime = await loadDevAccountSettingsRuntime(env);
    if (!runtime?.privateAccountProfilePort || !runtime.accountContactEmailPort)
      throw new Error("Expected both ports");
    const signal = new AbortController().signal;
    await runtime.privateAccountProfilePort.read(scopedProfile, signal);
    await runtime.accountContactEmailPort.read(contactActor);
    await expect(runtime.privateAccountProfilePort.read({ ...scopedProfile, accountId: "other" }, signal))
      .rejects.toMatchObject({ status: 403 });
    await expect(runtime.accountContactEmailPort.read({ ...contactActor, id: "other" }))
      .rejects.toMatchObject({ status: 403 });
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(runtime.accountContactEmailPort.read(contactActor)).rejects.toMatchObject({ status: 503 });
    await expect(runtime.privateAccountProfilePort.read(scopedProfile, signal)).rejects.toMatchObject({ status: 503 });
    expect(mocks.profileRead).toHaveBeenCalledOnce();
    expect(mocks.contactRead).toHaveBeenCalledOnce();
    await runtime.close();
    expect(mocks.closeConnection).toHaveBeenCalledOnce();
  });
});
