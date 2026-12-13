import { createApiClient } from "@/data/api/client";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import {
  accountDeletionPath,
  accountDeletionReceipt,
  type AccountDeletionReceipt,
} from "@/data/api/accountDeletionContracts";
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
  return {
    async read() {
      await assertScope();
      const client = createAuthenticatedApiClient(options, undefined, scope);
      return checked(await client.get(accountDeletionPath, accountDeletionReceipt.nullable()));
    },
    async submit(session: LocalSession) {
      await assertScope();
      if (session.identity?.userId !== scope.accountId || !session.accessToken)
        throw Error("ACCOUNT_DELETION_IDENTITY_MISMATCH");
      // A provisional provider session is never adopted or silently refreshed here.
      const client = createApiClient({ ...options, accessToken: session.accessToken });
      return checked(await client.post(accountDeletionPath, { confirmed: true }, accountDeletionReceipt));
    },
  };
}
