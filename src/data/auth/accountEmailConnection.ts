import { assertAccountRequestContext, captureAccountScope } from "./accountRequestContext";
import { requireAdoptedUserId } from "./authRepository";
import {
  readSupabaseDevEmailConnection,
  requestSupabaseDevEmailConnection,
  verifySupabaseDevEmailConnection,
} from "./devSupabaseAuth";
import { sessionAccessToken } from "./sessionAccessToken";

// Bind the whole sheet to its opening Account and generation.
export async function createCurrentEmailConnection(signal: AbortSignal) {
  const scope = await captureAccountScope(requireAdoptedUserId);
  const assertCurrent = async () => {
    if (signal.aborted) throw new Error("ACCOUNT_EMAIL_CONNECTION_CLOSED");
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    if (signal.aborted) throw new Error("ACCOUNT_EMAIL_CONNECTION_CLOSED");
  };
  const withToken = async <T>(work: (token: string) => Promise<T>) => {
    await assertCurrent();
    const { token } = await sessionAccessToken({ expectedUserId: scope.accountId });
    await assertCurrent();
    const value = await work(token);
    await assertCurrent();
    return value;
  };
  const fetchImplementation: typeof fetch = async (url, init) => {
    await assertCurrent();
    return fetch(url, init);
  };
  const options = { signal, fetchImplementation };
  return {
    read: () => withToken((token) => readSupabaseDevEmailConnection(token, scope.accountId, options)),
    request: (email: string, resend = false) => withToken((token) =>
      requestSupabaseDevEmailConnection(email, token, scope.accountId, { ...options, resend })),
    verify: (pendingEmail: string, recipientEmail: string, code: string) => withToken((token) =>
      verifySupabaseDevEmailConnection(pendingEmail, recipientEmail, code, token, scope.accountId, options)),
  };
}
