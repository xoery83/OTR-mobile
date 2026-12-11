import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import { ApiClientError, type ApiClientOptions } from "@/data/api/client";
import { createUuid } from "@/domain/localId";
import type { PrivateProfileNameDraft } from "@/domain/auth/privateAccountProfile";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import {
  privateAccountProfilePath,
  privateAccountProfileMutationSchema,
  privateAccountProfileReceiptSchema,
  privateAccountProfileSnapshotSchema,
  privateAccountProfileRecoverySchema,
  type PrivateAccountProfileMutation,
  type PrivateAccountProfileRecovery,
} from "@/data/api/privateAccountProfileContracts";
import {
  accountProfileBootstrapPath,
  accountProfileBootstrapSchema,
} from "@/data/api/accountProfileContracts";
import { assertAccountRequestContext, type AccountScope } from "./accountRequestContext";
import {
  createPrivateProfileLocalStore,
  type PrivateProfileDatabase,
  type PrivateProfileLocalState,
} from "./privateAccountProfileLocal";

// Online sync preflight only. Launch/offline Session restoration must not await it.
export function createAccountProfileRepository(
  account: () => Promise<string>,
  options: Omit<ApiClientOptions, "accessToken" | "accessTokenProvider"> = {},
  tokenProvider?: Parameters<typeof createAuthenticatedApiClient>[1],
  localDatabase?: PrivateProfileDatabase,
  profileSync?: { isOnline(): Promise<boolean> },
) {
  const local = localDatabase
    ? createPrivateProfileLocalStore(localDatabase, account, undefined, undefined, Boolean(profileSync))
    : undefined;
  async function privateClient(input: AccountScope) {
    const scope = Object.freeze({ ...input });
    await assertAccountRequestContext(scope, account);
    const client = createAuthenticatedApiClient(
      {
        ...options,
        maxResponseBytes: 65536,
        wrapFetch: (send) => {
          const wrapped = options.wrapFetch?.(send) ?? send;
          return async (target, init) => {
            await assertAccountRequestContext(scope, account);
            return wrapped(target, { ...init, redirect: "error" });
          };
        },
      },
      tokenProvider,
      scope,
    );
    return { scope, client };
  }
  const repository = {
    local: local ? { read: local.read, saveDraft: local.saveDraft } : undefined,
    async ensure(input: AccountScope) {
      const scope = Object.freeze({ ...input });
      await assertAccountRequestContext(scope, account);
      const client = createAuthenticatedApiClient(
        { ...options, maxResponseBytes: 4096 },
        tokenProvider,
        scope,
      );
      const result = await client.post(
        accountProfileBootstrapPath,
        {},
        accountProfileBootstrapSchema,
      );
      await assertAccountRequestContext(scope, account);
      if (result.accountId !== scope.accountId)
        throw Error("ACCOUNT_PROFILE_IDENTITY_REQUIRED");
      return result;
    },
    // Profile is independent of account bootstrap and offline session restoration.
    async readPrivate(input: AccountScope) {
      const { scope, client } = await privateClient(input);
      const result = await client.get(
        privateAccountProfilePath,
        privateAccountProfileSnapshotSchema,
      );
      await assertAccountRequestContext(scope, account);
      if (result.accountId !== scope.accountId)
        throw Error("ACCOUNT_PROFILE_IDENTITY_REQUIRED");
      await local?.cacheServer(scope, result);
      await assertAccountRequestContext(scope, account);
      return result;
    },
    async savePrivate(input: AccountScope, mutation: PrivateAccountProfileMutation) {
      const request = privateAccountProfileMutationSchema.parse(mutation);
      const { scope, client } = await privateClient(input);
      const result = await client.post(
        privateAccountProfilePath + "/operations",
        request,
        privateAccountProfileReceiptSchema,
        { "Idempotency-Key": request.operationId },
      );
      await assertAccountRequestContext(scope, account);
      if (
        result.accountId !== scope.accountId ||
        result.operationId !== request.operationId ||
        result.revision !== request.expectedRevision + 1
      )
        throw Error("ACCOUNT_PROFILE_RECEIPT_REQUIRED");
      return result;
    },
    async privateReceipt(input: AccountScope, operationId: string) {
      const operation = coreUuid.parse(operationId);
      const { scope, client } = await privateClient(input);
      const result = await client.get(
        privateAccountProfilePath + "/operations/" + operation,
        privateAccountProfileReceiptSchema,
      );
      await assertAccountRequestContext(scope, account);
      if (result.accountId !== scope.accountId || result.operationId !== operation)
        throw Error("ACCOUNT_PROFILE_RECEIPT_REQUIRED");
      return result;
    },
    async recoverPrivate(
      input: AccountScope,
      original: PrivateAccountProfileMutation,
    ): Promise<PrivateAccountProfileRecovery> {
      const request = privateAccountProfileMutationSchema.parse(original);
      const { scope, client } = await privateClient(input);
      const result = await client.get(
        privateAccountProfilePath + "/operations/" + request.operationId + "/recovery",
        privateAccountProfileRecoverySchema,
      );
      await assertAccountRequestContext(scope, account);
      if (
        result.status === "APPLIED" &&
        (result.receipt.accountId !== scope.accountId ||
          result.receipt.operationId !== request.operationId ||
          result.receipt.revision !== request.expectedRevision + 1)
      )
        throw Error("ACCOUNT_PROFILE_RECEIPT_REQUIRED");
      return result;
    },
  };

  if (!local || !profileSync) return { ...repository, sync: undefined };
  const store = local;
  const connectivity = profileSync;
  const refresh = async (scope: AccountScope): Promise<PrivateProfileLocalState | null> => {
    const state = await store.read(scope);
    try {
      if (!(await connectivity.isOnline())) return state;
      const pending = state?.pending;
      if (!pending) {
        await repository.readPrivate(scope);
        return store.read(scope);
      }
      if (pending.phase === "CONFLICT") return state;
      const { mutation } = pending;
      if (pending.phase === "DISPATCHED") {
        const original = await repository.recoverPrivate(scope, mutation);
        if (original.status !== "APPLIED") return store.read(scope);
      } else {
        // Confirm capability and the saved CAS base before reserving the first send.
        const base = await repository.readPrivate(scope);
        if (base.revision > mutation.expectedRevision) {
          await store.markConflict(scope, mutation.operationId, "STAGED");
          return store.read(scope);
        }
        if (base.revision !== mutation.expectedRevision ||
            !(await store.markDispatch(scope, mutation.operationId)))
          return store.read(scope);
        try {
          await repository.savePrivate(scope, mutation);
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 409 &&
              (error.code === "PROFILE_CONFLICT" || error.code === "PROFILE_OPERATION_COLLISION"))
            await store.markConflict(scope, mutation.operationId, "DISPATCHED");
          return store.read(scope);
        }
      }
      const accepted = await repository.readPrivate(scope);
      return await store.confirmReadback(scope, mutation.operationId, accepted);
    } catch {
      return store.read(scope);
    }
  };
  return {
    ...repository,
    sync: {
      refresh,
      async save(scope: AccountScope, draft: PrivateProfileNameDraft) {
        await store.stageSave(scope, draft, createUuid());
        return refresh(scope);
      },
    },
  };
}
