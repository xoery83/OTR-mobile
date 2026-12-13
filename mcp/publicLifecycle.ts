import { z } from "zod";
import { canonicalCoreJson } from "../src/domain/trip/tripCoreV2Json";
import {
  itemLifecycleBaseSchema,
  tripLifecycleBaseSchema,
  tripLifecycleReceiptSchema,
  tripLifecycleRequestSchema,
} from "../src/domain/trip/tripLifecycleContract";

const omitActor = { actorAccountId: true } as const;
const unknownOperation = z.strictObject({ outcome: z.literal("UNKNOWN"), operationId: z.uuid() });
const publicReceipt = z.strictObject(tripLifecycleReceiptSchema.shape).omit(omitActor)
  .refine((receipt) => receipt.operationId === receipt.request.operationId &&
    receipt.tripId === receipt.request.tripId);
const publicItemBase = itemLifecycleBaseSchema.omit(omitActor);
const publicTripBase = tripLifecycleBaseSchema.omit(omitActor);

const publicSchemas = new Map<string, z.ZodType>([
  ["TripLifecycleReceipt", publicReceipt],
  ["TripLifecycleReceiptOrUnknown", z.union([publicReceipt, unknownOperation])],
  ["ItemLifecycleBase", publicItemBase],
  ["TripLifecycleBase", publicTripBase],
]);

export const publicLifecycleSchema = (alias: string) => publicSchemas.get(alias);

type LifecycleScope = {
  accountId: string;
  tripId: unknown;
  itemId?: unknown;
  family?: unknown;
  operationId?: unknown;
  submitted?: unknown;
};

export function projectPublicLifecycle(alias: string, raw: unknown, status: number, scope: LifecycleScope) {
  if (alias === "TripLifecycleReceipt" || alias === "TripLifecycleReceiptOrUnknown") {
    if (alias === "TripLifecycleReceiptOrUnknown") {
      const unknown = unknownOperation.safeParse(raw);
      if (unknown.success && unknown.data.operationId === scope.operationId) return unknown.data;
    }
    const parsed = tripLifecycleReceiptSchema.safeParse(raw);
    // The owning Writer can return a terminal receipt or a regular HTTP error.
    if (!parsed.success) {
      if (status >= 400) return undefined;
      throw parsed.error;
    }
    const { actorAccountId, ...receipt } = parsed.data;
    if (actorAccountId !== scope.accountId || receipt.tripId !== scope.tripId ||
      receipt.operationId !== scope.operationId ||
      (alias === "TripLifecycleReceipt" &&
        (canonicalCoreJson(receipt.request) !== canonicalCoreJson(tripLifecycleRequestSchema.parse(scope.submitted)) ||
          status !== (receipt.outcome === "CONFLICT" ? 409 : receipt.outcome === "REJECTED" ? 422 : 200))))
      throw Error("MCP_LIFECYCLE_SCOPE_MISMATCH");
    return publicReceipt.parse(receipt);
  }

  const base = alias === "ItemLifecycleBase" ? itemLifecycleBaseSchema.parse(raw) : tripLifecycleBaseSchema.parse(raw);
  const { actorAccountId, ...projection } = base;
  if (actorAccountId !== scope.accountId || base.tripId !== scope.tripId ||
    ("itemId" in base && (base.itemId !== scope.itemId || base.family !== scope.family)))
    throw Error("MCP_LIFECYCLE_SCOPE_MISMATCH");
  return publicLifecycleSchema(alias)!.parse(projection);
}
