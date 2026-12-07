import { createAppleSignInAdapter } from "./appleSignIn";
import { createGoogleSignInAdapter } from "./googleSignIn";
import { getAccountGeneration } from "./accountGeneration";
import {
  linkSupabaseDevAppleIdentity,
  linkSupabaseDevProviderIdentity,
  readSupabaseDevLoginMethods,
} from "./devSupabaseAuth";
import { captureAccountScope, assertAccountRequestContext, withAccountApplyGate } from "./accountRequestContext";
import { readAdoptedLocalSession, readLocalSession, requireAdoptedUserId } from "./authRepository";
import { sessionAccessToken } from "./sessionAccessToken";
import type { SignInAdapter } from "./provisionalSignIn";
import type { AccountSignInMethod } from "@/domain/auth/localSession";

// Explicit Settings action only. Signing in never invokes identity linking.
export async function readCurrentLoginMethods(signal: AbortSignal) {
  const scope = await captureAccountScope(requireAdoptedUserId);
  const { token } = await sessionAccessToken({ expectedUserId: scope.accountId });
  const methods = await readSupabaseDevLoginMethods(token, scope.accountId, { signal });
  const current = await readAdoptedLocalSession();
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  if (signal.aborted || current?.accessToken !== token || current.identity?.userId !== scope.accountId)
    throw new Error("ACCOUNT_IDENTITY_READ_CHANGED");
  const signInMethod = current.signInMethod;
  return { methods, currentMethod: signInMethod && methods.includes(signInMethod) ? signInMethod : null };
}

export async function linkAppleToCurrentAccount(signal: AbortSignal) {
  return linkProviderToCurrentAccount("apple", signal);
}

export async function linkProviderToCurrentAccount(
  provider: Exclude<AccountSignInMethod, "email">,
  signal: AbortSignal,
) {
  const generation = getAccountGeneration();
  const current = await readLocalSession();
  if (!current?.accessToken || !current.identity?.userId)
    throw new Error("APPLE_SESSION_REQUIRED");
  const valid = () => !signal.aborted && getAccountGeneration() === generation;
  const exchange: NonNullable<Parameters<typeof createGoogleSignInAdapter>[1]> = async (credential, options) => {
    if (!valid() || credential.provider !== provider)
      throw new Error("APPLE_ACCOUNT_CHANGED");
    return credential.provider === "apple"
      ? linkSupabaseDevAppleIdentity(credential, current, options)
      : linkSupabaseDevProviderIdentity(credential, current, options);
  };
  const adapter: SignInAdapter = provider === "apple"
    ? createAppleSignInAdapter(undefined, exchange, undefined, undefined, false)
    : createGoogleSignInAdapter(undefined, exchange);
  await adapter.verify({ provider }, signal);
  await withAccountApplyGate(async () => {
    const active = await readLocalSession();
    if (
      !valid() ||
      active?.identity?.userId !== current.identity?.userId ||
      active?.refreshToken !== current.refreshToken
    )
      throw new Error("APPLE_ACCOUNT_CHANGED");
  });
}
