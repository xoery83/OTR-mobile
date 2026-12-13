import { z } from "zod";

export const accountDeletionPath = "/v1/account/deletion-request";
export const accountDeletionConfirmation = z.strictObject({ confirmed: z.literal(true) });
export const accountDeletionReceipt = z.strictObject({
  accountId: z.uuid(),
  requestId: z.uuid(),
  status: z.enum(["RECEIVED", "PROCESSING"]),
  receivedAt: z.iso.datetime({ offset: true }),
  dueAt: z.iso.datetime({ offset: true }),
}).refine((value) => Date.parse(value.dueAt) > Date.parse(value.receivedAt));
export type AccountDeletionReceipt = z.infer<typeof accountDeletionReceipt>;
