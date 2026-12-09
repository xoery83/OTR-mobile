import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDefaultAccountPrivateProfileEditor, readLocalAccountDisplayName, refreshActiveAccountPrivateProfile } from "./defaultAccountProfileRepository";
import { readCommittedLocalPrincipal, requireAdoptedUserId } from "@/data/auth/authRepository";
import { openGuestLocalWorkspace } from "@/data/auth/guestLocalWorkspace";
import { readInitializedDatabase } from "@/data/db/database";
import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import { privateProfileDraft } from "@/domain/auth/privateAccountProfile";
import { getNetworkStateAsync } from "expo-network";

vi.mock("expo-network", () => ({ getNetworkStateAsync: vi.fn(async () => ({ isConnected: false })) }));

vi.mock("@/data/auth/authRepository", () => ({ readCommittedLocalPrincipal: vi.fn(), requireAdoptedUserId: vi.fn() }));
vi.mock("@/data/auth/guestLocalWorkspace", () => ({ openGuestLocalWorkspace: vi.fn() }));
vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("@/data/auth/sessionAccessToken", () => ({ sessionAccessToken: vi.fn() }));
const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const database = {
  getFirstAsync: vi.fn<() => Promise<{ accepted_snapshot_json: string | null; draft_json: string } | null>>(async () => null),
  runAsync: vi.fn(async () => ({})),
  withTransactionAsync: vi.fn(async (work: () => Promise<void>) => work()),
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readCommittedLocalPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId: a });
  vi.mocked(requireAdoptedUserId).mockResolvedValue(a);
  vi.mocked(readInitializedDatabase).mockResolvedValue(database as never);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("UNEXPECTED_NETWORK");
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

it("opens the existing Account-scoped local editor without network or migration", async () => {
  const editor = await getDefaultAccountPrivateProfileEditor();
  if (!editor) throw Error("EXPECTED_ACCOUNT_EDITOR");
  expect(editor.scope.accountId).toBe(a);
  expect(Object.isFrozen(editor.scope)).toBe(true);
  expect(database.runAsync).not.toHaveBeenCalled();
  const draft = { ...privateProfileDraft(), displayName: "Saved offline" };
  expect(await editor.local.saveDraft(editor.scope, draft)).toMatchObject({ draft });
  expect(database.withTransactionAsync).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it("offers cloud sync to each committed registered Account without requiring a test identity", async () => {
  const first = await getDefaultAccountPrivateProfileEditor();
  expect(first).toMatchObject({ scope: { accountId: a }, sync: { refresh: expect.any(Function) } });
  advanceAccountGeneration();
  vi.mocked(readCommittedLocalPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId: b });
  vi.mocked(requireAdoptedUserId).mockResolvedValue(b);
  const second = await getDefaultAccountPrivateProfileEditor();
  expect(second).toMatchObject({ scope: { accountId: b }, sync: { refresh: expect.any(Function) } });
  expect(fetch).not.toHaveBeenCalled();
});

it("opens the committed Guest profile from its own workspace and keeps it out of Account name projection", async () => {
  const scope = { kind: "GUEST" as const, localId: a, generation: getAccountGeneration() };
  const local = { read: vi.fn(), saveDraft: vi.fn() };
  vi.mocked(readCommittedLocalPrincipal).mockResolvedValue({ kind: "GUEST", localId: a });
  vi.mocked(openGuestLocalWorkspace).mockResolvedValueOnce({ scope, profile: local } as never);
  await expect(getDefaultAccountPrivateProfileEditor()).resolves.toEqual({
    scope: { accountId: a, generation: scope.generation }, local,
  });
  await expect(readLocalAccountDisplayName(a)).resolves.toBeNull();
  expect(requireAdoptedUserId).not.toHaveBeenCalled();
  expect(readInitializedDatabase).not.toHaveBeenCalled();
});

it("does not treat an uncommitted Account as a Guest", async () => {
  vi.mocked(requireAdoptedUserId).mockRejectedValueOnce(Error("NO_COMMITTED_ACCOUNT"));
  await expect(getDefaultAccountPrivateProfileEditor()).rejects.toThrow();
  expect(readInitializedDatabase).not.toHaveBeenCalled();
});

it("rejects an Account switch while the startup database resolves", async () => {
  vi.mocked(readInitializedDatabase).mockImplementationOnce(async () => {
    advanceAccountGeneration();
    vi.mocked(requireAdoptedUserId).mockResolvedValue(b);
    return database as never;
  });
  await expect(getDefaultAccountPrivateProfileEditor()).rejects.toThrow(
    "Account changed",
  );
  expect(database.getFirstAsync).not.toHaveBeenCalled();
  expect(database.runAsync).not.toHaveBeenCalled();
});

it("creates a fresh B editor and fences retained A callbacks", async () => {
  const old = await getDefaultAccountPrivateProfileEditor();
  advanceAccountGeneration();
  vi.mocked(requireAdoptedUserId).mockResolvedValue(b);
  const current = await getDefaultAccountPrivateProfileEditor();
  if (!old || !current) throw Error("EXPECTED_ACCOUNT_EDITORS");
  expect(current.scope.accountId).toBe(b);
  await expect(old.local.saveDraft(old.scope, privateProfileDraft())).rejects.toThrow();
  await current.local.read(current.scope);
  expect(database.runAsync).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("projects only the active Account's saved Display Name offline", async () => {
  const draft = { ...privateProfileDraft(), displayName: "  旅行者 Zoë  " };
  database.getFirstAsync.mockResolvedValueOnce({
    accepted_snapshot_json: null, draft_json: JSON.stringify(draft),
  });
  await expect(readLocalAccountDisplayName(a)).resolves.toBe("旅行者 Zoë");
  await expect(readLocalAccountDisplayName(b)).resolves.toBeNull();
  expect(database.getFirstAsync).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it("drops a saved name read crossing an Account switch", async () => {
  database.getFirstAsync.mockImplementationOnce(async () => {
    advanceAccountGeneration();
    return { accepted_snapshot_json: null,
      draft_json: JSON.stringify({ ...privateProfileDraft(), displayName: "Former account" }) };
  });
  await expect(readLocalAccountDisplayName(a)).resolves.toBeNull();
});


it("shares one active Profile refresh between the operational wake and editor", async () => {
  let finish!: () => void;
  vi.mocked(getNetworkStateAsync).mockImplementationOnce(() =>
    new Promise((resolve) => { finish = () => resolve({ isConnected: false }); }));
  const first = getDefaultAccountPrivateProfileEditor();
  const second = getDefaultAccountPrivateProfileEditor();
  const [editorA, editorB] = await Promise.all([first, second]);
  if (!("sync" in editorA) || !editorA.sync || !("sync" in editorB) || !editorB.sync)
    throw Error("EXPECTED_PROFILE_SYNC");
  const refresh = editorA.sync.refresh(editorA.scope);
  expect(editorB.sync.refresh(editorB.scope)).toBe(refresh);
  const wake = refreshActiveAccountPrivateProfile(editorA.scope.generation);
  await vi.waitFor(() => expect(getNetworkStateAsync).toHaveBeenCalledOnce());
  finish();
  await Promise.all([refresh, wake]);
  expect(getNetworkStateAsync).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
