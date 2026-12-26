import { ApiClientError } from "@/data/api/client";
import { getAccountGeneration } from "./accountGeneration";
import { assertAccountRequestGeneration, type AccountScope } from "./accountRequestContext";
import { loadNativeApple } from "./appleSignIn";
import { readCommittedLocalSession } from "./authRepository";
import { readSupabaseDevAppleSubject, SupabaseDevAuthError } from "./devSupabaseAuth";
import { sessionAccessToken } from "./sessionAccessToken";

type ConfirmedSession = AccountScope & { accessToken: string };
type Subscription = { remove(): void };
type RevocationSdk = Pick<NonNullable<ReturnType<typeof loadNativeApple>>,
  "addRevokeListener" | "getCredentialStateAsync" | "AppleAuthenticationCredentialState">;
type Dependencies = {
  loadApple(): RevocationSdk | null;
  readSession: typeof readCommittedLocalSession;
  accessToken: typeof sessionAccessToken;
  readAppleSubject: typeof readSupabaseDevAppleSubject;
};

export function observeAppleCredentialRevocation(
  invalidateSession: (context: ConfirmedSession) => Promise<void>,
  onForeground: (verify: () => void) => Subscription,
  dependencies: Dependencies = {
    loadApple: loadNativeApple,
    readSession: readCommittedLocalSession,
    accessToken: sessionAccessToken,
    readAppleSubject: readSupabaseDevAppleSubject,
  },
) {
  const sdk = dependencies.loadApple();
  if (!sdk) return;

  const lifetime = new AbortController();
  let checking = false;
  let pending = false;
  const verify = () => {
    if (lifetime.signal.aborted) return;
    if (checking) {
      pending = true;
      return;
    }
    checking = true;
    const generation = getAccountGeneration();
    void (async () => {
      const session = await dependencies.readSession();
      const accountId = session?.identity?.userId;
      if (lifetime.signal.aborted || session?.signInMethod !== "apple" || !accountId) return;
      const scope = { accountId, generation };
      assertAccountRequestGeneration(scope);
      let token = session.accessToken;
      const verifyToken = async (accessToken: string) => {
        if (lifetime.signal.aborted) return;
        assertAccountRequestGeneration(scope);
        const subject = await dependencies.readAppleSubject(accessToken, accountId, {
          signal: lifetime.signal,
        });
        if (!subject || lifetime.signal.aborted) return;
        assertAccountRequestGeneration(scope);
        const credentialState = await sdk.getCredentialStateAsync(subject);
        if (lifetime.signal.aborted || credentialState !== sdk.AppleAuthenticationCredentialState.REVOKED)
          return;
        assertAccountRequestGeneration(scope);
        await invalidateSession({ ...scope, accessToken });
      };

      try {
        ({ token } = await dependencies.accessToken({ expectedUserId: accountId }));
        try {
          await verifyToken(token);
        } catch (error) {
          if (lifetime.signal.aborted || !(error instanceof SupabaseDevAuthError) ||
              ![401, 403, 404].includes(error.status ?? 0)) throw error;
          // An old access token may fail before the Apple subject can be read.
          // Confirm with Hosted Auth before treating that session as invalid.
          ({ token } = await dependencies.accessToken({ expectedUserId: accountId, forceRefresh: true, rejectedToken: token }));
          await verifyToken(token);
        }
      } catch (error) {
        if (lifetime.signal.aborted) return;
        if (token && error instanceof ApiClientError && error.code === "AUTH_REQUIRED" &&
            error.details === "provider_refresh_rejected") {
          assertAccountRequestGeneration(scope);
          await invalidateSession({ ...scope, accessToken: token });
          return;
        }
        // A refresh may supersede the checked token before the transition takes its lease.
        if (!(error instanceof Error) || error.message !== "AUTH_CONTEXT_CHANGED")
          return;
        assertAccountRequestGeneration(scope);
        const latest = await dependencies.readSession();
        if (latest?.signInMethod === "apple" && latest.identity?.userId === accountId &&
            latest.accessToken && latest.accessToken !== token)
          await verifyToken(latest.accessToken);
      }
    })().catch(() => {
      // An unavailable identity or native lookup cannot establish a revocation.
    }).finally(() => {
      checking = false;
      if (pending) {
        pending = false;
        verify();
      }
    });
  };

  const revocation = sdk.addRevokeListener(verify);
  const foreground = onForeground(verify);
  verify();
  return () => {
    lifetime.abort();
    foreground.remove();
    revocation.remove();
  };
}
