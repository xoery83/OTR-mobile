import { z } from "zod";
import { coreUuid } from "./tripCoreV2";

const instant = z.iso.datetime({ offset: true, precision: 6 });
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const name = z.string().min(1).max(256).refine((value) => value === value.trim());
const identity = {
  tripId: coreUuid,
  personId: coreUuid,
};
const base = {
  ...identity,
  version: z.literal(1),
  operationId: coreUuid,
  expectedEpoch: coreUuid,
  expectedAccessRevision: revision,
  expectedPersonUpdatedAt: instant,
};
export const tripPersonManagementCommand = z.discriminatedUnion("command", [
  z.strictObject({ ...base, command: z.literal("RENAME"), displayName: name }),
  z.strictObject({ ...base, command: z.literal("REMOVE") }),
]);
export const tripPersonManagementContext = z.strictObject({
  ...identity,
  actorAccountId: coreUuid,
  epoch: coreUuid,
  accessRevision: revision,
  personUpdatedAt: instant,
  displayName: z.string(),
  canRemove: z.boolean(),
});
export const tripPersonManagementReceipt = z.strictObject({
  receiptVersion: z.literal(1),
  actorAccountId: coreUuid,
  request: tripPersonManagementCommand,
  displayName: z.string(),
  personUpdatedAt: instant,
  removed: z.boolean(),
  committedAccessRevision: revision,
  acceptedAt: z.iso.datetime({ offset: true }),
}).superRefine((receipt, ctx) => {
  const { request } = receipt;
  if (
    receipt.removed !== (request.command === "REMOVE") ||
    (request.command === "RENAME" && receipt.displayName !== request.displayName) ||
    (receipt.removed
      ? receipt.committedAccessRevision !== request.expectedAccessRevision + 1
      : ![request.expectedAccessRevision, request.expectedAccessRevision + 1]
          .includes(receipt.committedAccessRevision))
  ) ctx.addIssue({ code: "custom", message: "Person management receipt mismatch" });
});

export type TripPersonManagementCommand = z.infer<typeof tripPersonManagementCommand>;
export type TripPersonManagementContext = z.infer<typeof tripPersonManagementContext>;
export type TripPersonManagementReceipt = z.infer<typeof tripPersonManagementReceipt>;

export function personTimestampMicros(value: string) {
  const milliseconds = Date.parse(value);
  const suffix = value.match(/\.(\d{4,6})(?:Z|[+-]\d\d:\d\d)$/)?.[1];
  return milliseconds * 1000 + (suffix ? Number(suffix.slice(3).padEnd(3, "0")) : 0);
}
