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

  it("opens Profile and Contact Email to any normal Account despite an older mount's QA metadata", async () => {
    const runtime = await loadDevAccountSettingsRuntime(env);
    if (!runtime?.privateAccountProfilePort || !runtime.accountContactEmailPort)
      throw new Error("Expected both ports");

    const secondActor = { id: "702a3777-be72-4e47-bad6-2afcfb8ada5d" } as AuthenticatedAccount;
    const secondProfile = { ...scopedProfile, accountId: secondActor.id };
    const signal = new AbortController().signal;
    await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60_000);
    await runtime.privateAccountProfilePort.read(secondProfile, signal);
    await runtime.accountContactEmailPort.read(secondActor);
    expect(mocks.profileRead).toHaveBeenCalledExactlyOnceWith(secondProfile, signal);
    expect(mocks.contactRead).toHaveBeenCalledExactlyOnceWith(secondActor);

    await runtime.close();
    await expect(runtime.accountContactEmailPort.read(secondActor)).rejects.toMatchObject({ status: 503 });
    await expect(runtime.privateAccountProfilePort.read(secondProfile, signal)).rejects.toMatchObject({ status: 503 });
    expect(mocks.closeConnection).toHaveBeenCalledOnce();
  });

  it("accepts a protected Contact Email-only Beta mount without a deadline", async () => {
    const { contactEmail } = JSON.parse(await mocks.readFile());
    mocks.readFile.mockResolvedValue(JSON.stringify({ contactEmail, contactEmailAccess: "beta" }));
    const runtime = await loadDevAccountSettingsRuntime(env);
    expect(runtime?.privateAccountProfilePort).toBeUndefined();
    await runtime?.accountContactEmailPort?.read(contactActor);
    expect(mocks.contactRead).toHaveBeenCalledWith(contactActor);
    await runtime?.close();
  });

  it("accepts Profile-only Beta configuration without a clock or allowlist", async () => {
    mocks.readFile.mockResolvedValue(JSON.stringify({ privateProfile: true }));
    const runtime = await loadDevAccountSettingsRuntime(env);
    expect(runtime?.accountContactEmailPort).toBeUndefined();
    const signal = new AbortController().signal;
    await runtime?.privateAccountProfilePort?.read(scopedProfile, signal);
    expect(mocks.profileRead).toHaveBeenCalledExactlyOnceWith(scopedProfile, signal);
    await runtime?.close();
  });
});
