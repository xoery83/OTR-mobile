import { createHash } from "node:crypto";
import { z } from "zod";
import {
  betaCoreReceiptProjectionSchema,
  betaCoreStatusOnlySchema,
  betaUnknownOperationSchema,
} from "../backend/src/mcpBetaApiSchemas";
import { coreReceiptStatus } from "../backend/src/tripCoreV2Commands";
import { validateCoreCommand } from "../src/domain/trip/tripCoreV2Commands";
import { coreHashValue } from "../src/domain/trip/tripCoreV2Read";
import { coreReceiptSchema, validateCoreReceipt } from "../src/domain/trip/tripCoreV2Receipt";
import type { ImportHash } from "../src/domain/trip/flightImportReview";

const hash: ImportHash = async (bytes) => createHash("sha256").update(bytes).digest("hex");
const errorCode = z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/);
const vectorEntry = coreReceiptSchema.shape.targetVector.element;
const publicVector = vectorEntry.extend({ kind: vectorEntry.shape.kind.exclude(["SOURCE"]) });
const coreReceiptSummary = coreReceiptSchema
  .pick({
    tripId: true,
    operationId: true,
    command: true,
    receiptSha256: true,
    outcome: true,
    committedAt: true,
  })
  .extend({
    projection: z.literal("SUMMARY"),
    domainReceiptId: z.uuid(),
    targetVector: z.array(publicVector).max(32),
    result: coreReceiptSchema.shape.result.omit({ custodyGrantId: true }),
    errorCode: errorCode.nullable(),
  });
const publicCoreReceipt = z.discriminatedUnion("projection", [coreReceiptSummary, betaCoreStatusOnlySchema]);
const publicCoreOperation = z.union([publicCoreReceipt, betaUnknownOperationSchema]);

export function publicCoreReceiptSchema(alias: string) {
  if (alias === "CoreReceiptProjection") return publicCoreReceipt;
  if (alias === "CoreReceiptOrUnknown") return publicCoreOperation;
  return undefined;
}

export async function projectPublicCoreReceipt(alias: string, raw: unknown, scope: {
  accountId: string;
  tripId: unknown;
  operationId: unknown;
  submitted?: unknown;
}) {
  if (alias === "CoreReceiptOrUnknown") {
    const unknown = betaUnknownOperationSchema.safeParse(raw);
    if (unknown.success) {
      if (unknown.data.operationId !== scope.operationId) throw Error("MCP_CORE_RECEIPT_SCOPE_MISMATCH");
      return unknown.data;
    }
  }
  const projection = betaCoreReceiptProjectionSchema.parse(raw);
  if (projection.projection === "STATUS_ONLY") {
    if (projection.operationId !== scope.operationId) throw Error("MCP_CORE_RECEIPT_SCOPE_MISMATCH");
    // The owning replay endpoint has already applied its current-access check.
    return projection;
  }
  const receipt = await validateCoreReceipt(projection.receipt, hash);
  if (receipt.actorAccountId !== scope.accountId || receipt.tripId !== scope.tripId ||
      receipt.operationId !== scope.operationId)
    throw Error("MCP_CORE_RECEIPT_SCOPE_MISMATCH");
  if (alias === "CoreReceiptProjection") {
    const command = validateCoreCommand(scope.submitted);
    if (receipt.command !== command.command ||
        receipt.intentSha256 !== await coreHashValue("otr-trip-core-intent-v2", command, hash))
      throw Error("MCP_CORE_RECEIPT_INTENT_MISMATCH");
  }
  if (receipt.targetVector.some(({ kind }) => kind === "SOURCE"))
    return coreReceiptStatus(projection.domainReceiptId, receipt);
  const { custodyGrantId: _custodyGrantId, ...result } = receipt.result;
  return coreReceiptSummary.parse({
    projection: "SUMMARY",
    domainReceiptId: projection.domainReceiptId,
    tripId: receipt.tripId,
    operationId: receipt.operationId,
    command: receipt.command,
    receiptSha256: receipt.receiptSha256,
    targetVector: receipt.targetVector,
    outcome: receipt.outcome,
    result,
    errorCode: errorCode.safeParse(receipt.errorCode).data ?? null,
    committedAt: receipt.committedAt,
  });
}
