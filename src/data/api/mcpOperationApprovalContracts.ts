import { tripLifecycleRequestSchema } from "@/domain/trip/tripLifecycleContract";
import { z } from "zod";
import { tripMetadataWireUpdateSchema } from "@/domain/trip/tripMetadataV2Contract";
import {
  journeyCurrencyCommitRequestSchema,
  journeyCurrencyPreviewRequestSchema,
  journeyCurrencyPreviewSchema,
} from "./ledgerCurrencyContracts";

export const operationApprovalStateSchema = z.enum([
  "MISSING",
  "PENDING",
  "APPROVED",
  "DECLINED",
  "EXPIRED",
]);
const operationApprovalBaseSchema = z.object({
  id: z.uuid(),
  state: operationApprovalStateSchema,
  accountId: z.uuid(),
  clientId: z.uuid(),
  clientName: z.string(),
  resource: z.url(),
  tripId: z.uuid(),
  operationId: z.uuid(),
  digest: z.string(),
  targetName: z.string().optional(),
  completed: z.boolean(),
  expiresAt: z.string().nullable(),
  decisionAt: z.string().nullable(),
  csrfContext: z.string().optional(),
});
const currencyCodeSchema = journeyCurrencyPreviewRequestSchema.shape.proposedCurrency;
const currencyChangeSchema = journeyCurrencyPreviewSchema
  .pick({
    settingsRevision: true,
    affectedExpenses: true,
    expectedUnresolvedCount: true,
  })
  .extend({ currentCurrency: currencyCodeSchema, proposedCurrency: currencyCodeSchema });
const currencyApprovalViewSchema = operationApprovalBaseSchema
  .extend({
    kind: z.literal("TRIP_CURRENCY"),
    targetName: z.string().refine((name) => name.trim().length > 0),
    currencyChange: currencyChangeSchema,
    call: z.object({ request: journeyCurrencyCommitRequestSchema.strict() }),
  })
  .refine(
    ({ currencyChange, call: { request } }) =>
      currencyChange.proposedCurrency === request.proposedCurrency &&
      currencyChange.settingsRevision === request.baseSettingsRevision,
  );
export const operationApprovalViewSchema = z.union([
  operationApprovalBaseSchema.extend({
    kind: z.undefined().optional(),
    currencyChange: z.never().optional(),
    call: z.object({ request: tripMetadataWireUpdateSchema }),
  }),
  operationApprovalBaseSchema.extend({
    kind: z.literal("TRIP_DELETE"),
    currencyChange: z.never().optional(),
    call: z.object({
      request: tripLifecycleRequestSchema.extend({ action: z.literal("DELETE") }),
    }),
  }),
  currencyApprovalViewSchema,
]);
export const operationApprovalDecisionSchema = z.object({
  id: z.uuid(),
  state: operationApprovalStateSchema,
  expiresAt: z.string().nullable(),
  decisionAt: z.string().nullable(),
  completed: z.boolean(),
});
export type OperationApprovalView = z.infer<typeof operationApprovalViewSchema>;
