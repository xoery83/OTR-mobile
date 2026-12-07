import { readCommittedLocalPrincipal, requireAdoptedUserId } from "@/data/auth/authRepository";
import { createAccountProfileRepository } from "@/data/auth/accountProfileRepository";
import {
  assertAccountRequestContext,
  captureAccountScope,
} from "@/data/auth/accountRequestContext";
import { readInitializedDatabase } from "@/data/db/database";
import { getAccountGeneration } from "@/data/auth/accountGeneration";

// Page entry uses the committed principal and startup-owned SQLite database.
export async function getDefaultAccountPrivateProfileEditor(syncAccountId?: string) {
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
    scope.accountId === syncAccountId ? {
      async isOnline() {
        const { getNetworkStateAsync } = await import("expo-network");
        const state = await getNetworkStateAsync();
        return state.isConnected === true && state.isInternetReachable === true;
      },
    } : undefined,
  );
  if (!local) throw Error("PRIVATE_PROFILE_LOCAL_UNAVAILABLE");
  return { scope, local, registeredAccount: true as const, ...(sync ? { sync } : {}) };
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
