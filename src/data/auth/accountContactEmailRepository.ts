import { z } from "zod";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import {
  accountContactEmailPath,
  accountContactEmailCommandSchema,
  accountContactEmailReceiptSchema,
  accountContactEmailSnapshotSchema,
  type AccountContactEmailCommand,
} from "@/domain/auth/accountContactEmail";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { assertAccountRequestContext, withAccountApplyGate, type AccountScope } from "./accountRequestContext";
import { requireAdoptedUserId } from "./authRepository";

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
  const key = `otr.account.contact-email.op.${coreUuid.parse(scope.accountId)}`;
  // A durable pointer retains the original operation. The email and OTP never enter storage here.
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
  return {
    rememberedOperation,
    async read() {
      await assertCurrent();
      return checked(await client().get(accountContactEmailPath, accountContactEmailSnapshotSchema));
    },
    async execute(input: AccountContactEmailCommand) {
      const command = accountContactEmailCommandSchema.parse(input);
      await withAccountApplyGate(async () => {
        if (await rememberedOperation()) throw Error("CONTACT_EMAIL_RECOVERY_REQUIRED");
        await (await secureStore()).setItemAsync(key, command.operationId);
      });
      await assertCurrent();
      const receipt = await checked(await client().post(operations, command,
        accountContactEmailReceiptSchema, { "Idempotency-Key": command.operationId }), command.operationId);
      await clearOperation(command.operationId);
      return receipt;
    },
    async recover(operationId: string) {
      await assertCurrent();
      const result = await client().get(`${operations}/${coreUuid.parse(operationId)}`, recoverySchema);
      if (result.status !== "RECORDED") return null;
      const receipt = await checked(result.receipt, operationId);
      await clearOperation(operationId);
      return receipt;
    },
  };
}
