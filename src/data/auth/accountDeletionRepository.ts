import { createApiClient } from "@/data/api/client";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import {
  accountDeletionPath,
  accountDeletionReceipt,
  type AccountDeletionReceipt,
} from "@/data/api/accountDeletionContracts";
import { emailLoginOtpLength, isCompleteEmailOtp } from "@/domain/auth/emailOtp";
import {
  readSupabaseDevDeletionEmail, requestSupabaseDevEmailOtp, revokeSupabaseDevSession, verifySupabaseDevEmailOtp,
} from "./devSupabaseAuth";
import { sessionAccessToken } from "./sessionAccessToken";
import type { LocalSession } from "@/domain/auth/localSession";
import { assertAccountRequestContext, assertAccountRequestGeneration, type AccountScope } from "./accountRequestContext";
import { requireAdoptedUserId } from "./authRepository";

export function createAccountDeletionRepository(scope: AccountScope, signal: AbortSignal) {
  const assertScope = () => assertAccountRequestContext(scope, requireAdoptedUserId);
  const options = {
    maxResponseBytes: 2_048,
    signal,
    assertRequestCurrent: () => assertAccountRequestGeneration(scope),
  };
  const checked = async <T extends AccountDeletionReceipt | null>(value: T) => {
    await assertScope();
    if (value !== null && value.accountId !== scope.accountId)
      throw Error("ACCOUNT_DELETION_RESULT_BINDING");
    return value;
  };
  let destination: string | undefined;
  async function readVerifiedDestination() {
    await assertScope();
    const { token } = await sessionAccessToken({ expectedUserId: scope.accountId });
    const verifiedEmail = await readSupabaseDevDeletionEmail(token, scope.accountId, { signal });
    await assertScope();
    if (!verifiedEmail) throw Error("ACCOUNT_DELETION_EMAIL_REQUIRED");
    return { verifiedEmail, token };
  }
  return {
    async sendVerification() {
      const { verifiedEmail } = await readVerifiedDestination();
      if (destination && verifiedEmail !== destination)
        throw Error("ACCOUNT_DELETION_IDENTITY_MISMATCH");
      await requestSupabaseDevEmailOtp(verifiedEmail, { allowRegistration: false, signal });
      await assertScope();
      destination = verifiedEmail;
      return verifiedEmail;
    },
    async verifyCode(code: string) {
      if (!destination || !isCompleteEmailOtp(code, emailLoginOtpLength))
        throw Error("ACCOUNT_DELETION_OTP_REQUIRED");
      const { verifiedEmail, token } = await readVerifiedDestination();
      if (verifiedEmail !== destination) throw Error("ACCOUNT_DELETION_IDENTITY_MISMATCH");
      const fresh = await verifySupabaseDevEmailOtp(verifiedEmail, code, { signal });
      try {
        await assertScope();
        if (signal.aborted || !fresh.accessToken || fresh.accessToken === token ||
            fresh.identity?.userId !== scope.accountId ||
            fresh.verifiedEmailOtpAddress !== destination)
          throw Error("ACCOUNT_DELETION_IDENTITY_MISMATCH");
        return fresh;
      } catch (error) {
        if (fresh.accessToken && fresh.accessToken !== token)
          void revokeSupabaseDevSession(fresh.accessToken).catch(() => undefined);
        throw error;
      }
    },
    async read() {
      await assertScope();
      const client = createAuthenticatedApiClient(options, undefined, scope);
      return checked(await client.get(accountDeletionPath, accountDeletionReceipt.nullable()));
    },
    async submit(session: LocalSession) {
      await assertScope();
      if (session.identity?.userId !== scope.accountId || session.signInMethod !== "email" ||
          !destination || session.verifiedEmailOtpAddress !== destination || !session.accessToken)
        throw Error("ACCOUNT_DELETION_IDENTITY_MISMATCH");
      // A provisional provider session is never adopted or silently refreshed here.
      const client = createApiClient({ ...options, accessToken: session.accessToken });
      return checked(await client.post(accountDeletionPath, { confirmed: true }, accountDeletionReceipt));
    },
  };
}
