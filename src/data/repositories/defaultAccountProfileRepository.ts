import { readCommittedLocalPrincipal, requireAdoptedUserId } from "@/data/auth/authRepository";
import { createAccountProfileRepository } from "@/data/auth/accountProfileRepository";
import {
  assertAccountRequestContext,
  captureAccountScope,
  type AccountScope,
} from "@/data/auth/accountRequestContext";
import { readInitializedDatabase } from "@/data/db/database";
import { getAccountGeneration } from "@/data/auth/accountGeneration";

type ProfileRefresh = NonNullable<ReturnType<typeof createAccountProfileRepository>["sync"]>["refresh"];
let activeRefresh: {
  scope: AccountScope;
  result: ReturnType<ProfileRefresh>;
} | undefined;

// Page entry uses the committed principal and startup-owned SQLite database.
export async function getDefaultAccountPrivateProfileEditor() {
  const generation = getAccountGeneration();
  const principal = await readCommittedLocalPrincipal();
  if (generation !== getAccountGeneration()) throw Error("Account changed during Profile entry.");
  if (principal?.kind === "GUEST") {
    const { openGuestLocalWorkspace } = await import("@/data/auth/guestLocalWorkspace");
    const guest = await openGuestLocalWorkspace();
    if (guest.scope.localId !== principal.localId || guest.scope.generation !== generation)
      throw Error("PRIVATE_PROFILE_ENTRY_GENERATION_MISMATCH");
    return { scope: Object.freeze({ accountId: principal.localId, generation }), local: guest.profile };
  }
  const scope = await captureAccountScope(requireAdoptedUserId);
  if (scope.generation !== generation) throw Error("Account changed during Profile entry.");
  const database = await readInitializedDatabase();
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  const { local, sync } = createAccountProfileRepository(
    requireAdoptedUserId,
    {},
    undefined,
    database,
    {
      async isOnline() {
        const { getNetworkStateAsync } = await import("expo-network");
        const state = await getNetworkStateAsync();
        return state.isConnected === true && state.isInternetReachable === true;
      },
    },
  );
  if (!local) throw Error("PRIVATE_PROFILE_LOCAL_UNAVAILABLE");
  const refresh: ProfileRefresh = (input) => {
    if (!sync) return Promise.resolve(null);
    if (activeRefresh?.scope.accountId === input.accountId &&
        activeRefresh.scope.generation === input.generation) return activeRefresh.result;
    const result = sync.refresh(input).finally(() => {
      if (activeRefresh?.result === result) activeRefresh = undefined;
    });
    activeRefresh = { scope: { ...input }, result };
    return result;
  };
  return { scope, local, registeredAccount: true as const, ...(sync ? { sync: { ...sync, refresh } } : {}) };
}

export async function refreshActiveAccountPrivateProfile(generation: number) {
  if (generation !== getAccountGeneration()) return;
  const editor = await getDefaultAccountPrivateProfileEditor();
  if ("sync" in editor && editor.scope.generation === generation) await editor.sync?.refresh(editor.scope);
}

// Only the saved name of the active Account is projected outside the Profile editor.
export async function readLocalAccountDisplayName(accountId: string) {
  try {
    const principal = await readCommittedLocalPrincipal();
    if (principal?.kind !== "ACCOUNT" || principal.accountId !== accountId) return null;
    const editor = await getDefaultAccountPrivateProfileEditor();
    if (editor.scope.accountId !== accountId) return null;
    const profile = await editor.local.read(editor.scope);
    if (editor.scope.generation !== getAccountGeneration() || profile?.accountId !== accountId)
      return null;
    return profile.draft.displayName.trim() || null;
  } catch {
    return null;
  }
}
