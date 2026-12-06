import { z } from "zod";
import { coreHash, coreUuid, type CoreItem } from "@/domain/trip/tripCoreV2";
import { createUuid } from "@/domain/localId";
import type { LedgerExpenseDatabase } from "./ledgerExpenseRepository";

export type NewExpenseItemSource = Readonly<{ itemId: string; generation: number }>;

export type NewExpenseItemOrigin = Readonly<{
  title: string;
  family?: CoreItem["experience_family"];
  epoch: string | null;
  itemCreate: { operationId: string; intentSha256: string } | null;
}>;

export const deferredExpenseItemKind = "LEDGER_EXPENSE_ITEM_DEFERRED";
export const deferredExpenseItemSchema = z.strictObject({
  itemId: coreUuid,
  epoch: coreUuid.nullable(),
  itemCreate: z.strictObject({ operationId: coreUuid, intentSha256: coreHash }).nullable(),
  expenseCreateOperationId: z.string().min(1),
  linkId: coreUuid,
  linkOperationId: coreUuid,
});

export async function retainNewExpenseItemRelation(
  database: LedgerExpenseDatabase,
  scope: { accountId: string; tripId: string },
  expenseId: string,
  expenseCreateOperationId: string,
  itemId: string,
  origin: NewExpenseItemOrigin,
  at: string,
) {
  const id = createUuid();
  const payload = deferredExpenseItemSchema.parse({
    itemId, epoch: origin.epoch, itemCreate: origin.itemCreate, expenseCreateOperationId, linkId: createUuid(), linkOperationId: createUuid(),
  });
  await database.runAsync(
    `INSERT INTO sync_operations (
       id,trip_id,owner_user_id,entity_type,entity_id,operation_type,idempotency_key,
       payload_json,status,attempt_count,created_at,updated_at
     ) VALUES (?,?,?,'TRIP_LOCAL_ACTION',?,?,?,?,'DEPENDENCY_BLOCKED',0,?,?)`,
    id, scope.tripId, scope.accountId, expenseId, deferredExpenseItemKind, id,
    JSON.stringify(payload), at, at,
  );
}
