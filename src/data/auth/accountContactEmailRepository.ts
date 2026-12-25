import { z } from "zod";
import { ApiClientError } from "@/data/api/client";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import {
  accountContactEmailPath,
  accountContactEmailCommandSchema,
  accountContactEmailReceiptSchema,
  accountContactEmailSnapshotSchema,
  contactEmailCacheKey,
  type AccountContactEmailCommand,
} from "@/domain/auth/accountContactEmail";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { assertAccountRequestContext, withAccountApplyGate, type AccountScope } from "./accountRequestContext";
import { requireAdoptedUserId } from "./authRepository";

const cachedContactSchema = accountContactEmailSnapshotSchema.pick({ accountId: true, verified: true });

const recoverySchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("RECORDED"), receipt: accountContactEmailReceiptSchema }),
  z.strictObject({ status: z.literal("ABSENT_UNCONFIRMED") }),
]);

export function createAccountContactEmailRepository(scope: AccountScope, signal: AbortSignal) {
  const assertCurrent = () => assertAccountRequestContext(scope, requireAdoptedUserId);
  const client = () => createAuthenticatedApiClient({
    maxResponseBytes: 8192,
    signal,
    fetchImplementation: (url, init) => fetch(url, { ...init, redirect: "error" }),
  }, undefined, scope);
  const operations = accountContactEmailPath + "/operations";
  const accountId = coreUuid.parse(scope.accountId);
  const key = `otr.account.contact-email.op.${accountId}`;
  const cacheKey = contactEmailCacheKey(accountId);
  // The operation pointer contains no email or OTP. The separate secure cache
  // contains only the last server-confirmed address for the committed Account.
  const secureStore = async () => {
    const store = await import("expo-secure-store");
    await assertCurrent();
    return store;
  };
  async function rememberedOperation() {
    const raw = await (await secureStore()).getItemAsync(key);
    await assertCurrent();
    return raw ? coreUuid.parse(raw) : null;
  }
  async function clearOperation(operationId: string) {
    await withAccountApplyGate(async () => {
      if (await rememberedOperation() === operationId)
        await (await secureStore()).deleteItemAsync(key);
    });
  }
  async function checked<T extends { accountId: string }>(data: T, operationId?: string) {
    await assertCurrent();
    if (data.accountId !== scope.accountId ||
        (operationId && (!("operationId" in data) || data.operationId !== operationId)))
      throw Error("CONTACT_EMAIL_RESULT_BINDING");
    return data;
  }
  async function clearCachedVerified() {
    await withAccountApplyGate(async () => {
      await (await secureStore()).deleteItemAsync(cacheKey);
    });
  }
  async function invalidateCacheOnDenied(error: unknown): Promise<never> {
    if (error instanceof ApiClientError && (error.status === 401 || error.status === 403))
      await clearCachedVerified().catch(() => undefined);
    throw error;
  }
  return {
    rememberedOperation,
    async readCachedVerified() {
      const raw = await (await secureStore()).getItemAsync(cacheKey);
      await assertCurrent();
      if (!raw) return null;
      return (await checked(cachedContactSchema.parse(JSON.parse(raw)))).verified;
    },
    async read() {
      await assertCurrent();
      const snapshot = await checked(await client()
        .get(accountContactEmailPath, accountContactEmailSnapshotSchema)
        .catch(invalidateCacheOnDenied));
      if (snapshot.verified) {
        await withAccountApplyGate(async () => {
          const store = await secureStore();
          if (!signal.aborted)
            await store.setItemAsync(cacheKey, JSON.stringify({ accountId, verified: snapshot.verified }));
        }).catch(() => undefined);
      } else if (!signal.aborted) {
        await clearCachedVerified().catch(() => undefined);
      }
      return checked(snapshot);
    },
    async execute(input: AccountContactEmailCommand) {
      const command = accountContactEmailCommandSchema.parse(input);
      await withAccountApplyGate(async () => {
        if (await rememberedOperation()) throw Error("CONTACT_EMAIL_RECOVERY_REQUIRED");
        await (await secureStore()).setItemAsync(key, command.operationId);
      });
      await assertCurrent();
      const receipt = await checked(await client().post(operations, command,
        accountContactEmailReceiptSchema, { "Idempotency-Key": command.operationId })
        .catch(invalidateCacheOnDenied), command.operationId);
      await clearOperation(command.operationId);
      return receipt;
    },
    async recover(operationId: string) {
      await assertCurrent();
      const result = await client().get(`${operations}/${coreUuid.parse(operationId)}`, recoverySchema)
        .catch(invalidateCacheOnDenied);
      if (result.status !== "RECORDED") return null;
      const receipt = await checked(result.receipt, operationId);
      await clearOperation(operationId);
      return receipt;
    },
  };
}
