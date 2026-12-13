import { createHash } from "node:crypto";
import { z } from "zod";
import { rosterSnapshotSchema } from "../src/domain/trip/tripPersonCloudCreate";
import { publicPersonalPaymentListSchema, publicPersonalPaymentReadSchema } from "../src/data/api/ledgerSettlementContracts";
import { validatePlan } from "../docs/mcp/beta-layer2/schema/validate";
import { responseSchemas } from "../docs/mcp/beta-layer2/schema/responses";
import {
  ledgerHistoryPageSchema,
  publicLedgerHistoryPageSchema,
  publicLedgerExportSchema,
  publicPersonalPaymentExportSchema,
  publicPersonalPaymentAuditPageSchema,
} from "../backend/src/ledgerBetaRead";
import { ledgerOperationStatusSchema } from "../backend/src/ledgerOperationRead";

// Actual reads still validate the owning roster refinements before projecting the public shape.
export const publicRosterSchema = z.strictObject(rosterSnapshotSchema.shape).omit({ actorAccountId: true });

const personalPaymentHistoryCall = z.object({
  capabilityId: z.literal("otr.ledger.history"),
  query: z.object({ targetKind: z.literal("PERSONAL_PAYMENT") }),
});

const personalPaymentExportCall = z.object({
  capabilityId: z.literal("otr.ledger.export"),
  query: z.object({ scope: z.literal("PERSONAL_PAYMENTS") }),
});

function publicPlanResponseSchema(alias: string, call: unknown) {
  if (alias === "PersonalPaymentList") return publicPersonalPaymentListSchema;
  if (alias === "PersonalPaymentRead") return publicPersonalPaymentReadSchema;
  if (alias === "LedgerDataExport") {
    return personalPaymentExportCall.safeParse(call).success
      ? publicPersonalPaymentExportSchema
      : publicLedgerExportSchema;
  }
  if (alias === "LedgerHistoryPage" && personalPaymentHistoryCall.safeParse(call).success)
    return publicPersonalPaymentAuditPageSchema;
  return undefined;
}

export function validateBetaPlan(
  plan: unknown,
  results: Record<string, unknown> = {},
  identities: Record<string, string> = {},
  publicResource = false,
) {
  const original = {
    LedgerHistoryPage: responseSchemas.LedgerHistoryPage,
    LedgerOperationStatus: responseSchemas.LedgerOperationStatus,
    RosterSnapshot: responseSchemas.RosterSnapshot,
  };
  // The frozen validator is synchronous; restore its aliases before returning.
  try {
    responseSchemas.LedgerHistoryPage = publicResource ? publicLedgerHistoryPageSchema : ledgerHistoryPageSchema;
    responseSchemas.LedgerOperationStatus = ledgerOperationStatusSchema;
    if (publicResource) responseSchemas.RosterSnapshot = publicRosterSchema;
    const result = validatePlan(plan, results, identities, publicResource ? publicPlanResponseSchema : undefined);
    const steps = (
      plan as {
        steps: {
          id: string;
          stage: string;
          confirmation: { boundStepIds: string[] } | null;
        }[];
      }
    ).steps;
    for (const step of steps.filter((s) => s.stage === "CONFIRM")) {
      const bound = step.confirmation?.boundStepIds;
      if (
        !bound?.length ||
        bound.some(
          (id) => id === step.id || steps.find((s) => s.id === id)?.stage !== "APPLY",
        )
      )
        throw Error("CONFIRM_MUST_BIND_DOWNSTREAM_APPLY");
    }
    return result;
  } finally {
    Object.assign(responseSchemas, original);
  }
}

export function resolveBetaPlanIdentities(plan: unknown, accountId: string, publicResource = false) {
  validateBetaPlan(plan, undefined, undefined, publicResource);
  const parsed = plan as { intentId: string };
  const identities: Record<string, string> = {};
  function visit(value: unknown) {
    if (!value || typeof value !== "object") return;
    if ("$identity" in value) {
      const ref = value.$identity as { stepId: string; kind: string };
      const key = `${parsed.intentId}:${ref.stepId}:${ref.kind}`;
      const hash = createHash("sha256")
        .update(JSON.stringify(["otr.mcp-beta.identity/1", accountId, key]))
        .digest("hex");
      identities[key] =
        `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    } else for (const child of Object.values(value)) visit(child);
  }
  visit(plan);
  return {
    namespace: "otr.mcp-beta.identity/1",
    ...(!publicResource && { accountId }),
    intentId: parsed.intentId,
    identities,
    executed: false,
  };
}
