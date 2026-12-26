import { registerAttachmentTools, attachmentGuide, type FileTools } from "./attachmentTools";
import { projectPublicTripResult, publicTripResultSchema } from "./publicTripResult";
import { projectPublicCoreReceipt, publicCoreReceiptSchema } from "./publicCoreReceipt";
import { projectPublicLifecycle, publicLifecycleSchema } from "./publicLifecycle";
import { projectPublicCoreCollection, type PublicCoreAccountReference } from "./publicCoreCollection";
import {
  publicLedgerExportSchema,
  publicLedgerHistoryPageSchema,
  publicSettlementHistoryPageSchema,
  publicSettlementPageSchema,
  publicSettlementPaymentPageSchema,
} from "../backend/src/ledgerBetaRead";
import {
  publicFinalizedSettlementSchema,
  publicPersonalSettlementReviewSchema,
} from "../backend/src/mcpPublicSettlementProjection";
import { publicPersonalPaymentListSchema, publicPersonalPaymentReadSchema } from "../src/data/api/ledgerSettlementContracts";
import { projectPublicMcpLedgerResult, publicMcpResource } from "../backend/src/mcpPublicPaymentProjection";
import { createLedgerPaymentRecordRequestSchema } from "../src/data/api/ledgerMutationContracts";
import { EXPENSE_CATEGORIES } from "../src/domain/ledger/expenseCategories";
import type { RiskAdmission } from "../backend/src/mcpRiskAdmission";
import type { McpAuthorizationStage, McpFailureStage } from "../backend/src/mcpIngress";
import {
  assessBetaRisk,
  assessRiskPlan,
  bindRiskExecutionPlan,
  riskRegistry,
  riskPlanSchema,
  p5ServiceIdentityFields,
} from "./betaRisk";
import type { createInChatConfirmationProbe } from "./inChatConfirmation";
import type { BetaEvidence } from "./betaEvidence";
import { AsyncLocalStorage } from "node:async_hooks";
import { createBetaLegacySessions } from "./betaLegacySessions";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { t } from "../src/ui/locale";
import { coreBoundarySchema, coreDateBoundary } from "../src/domain/trip/tripCoreV2Temporal";
import {
  McpServer,
  createMcpHandler as createSdkMcpHandler,
  type CallToolResult,
  inputRequired,
  acceptedContent,
  inputResponse,
} from "@modelcontextprotocol/server";
import registryArtifact from "../docs/mcp/beta-contract-v1/CAPABILITY_REGISTRY_V1.json";
import descriptions from "../docs/mcp/beta-layer2/TOOL_DESCRIPTIONS.json";
import manifest from "../docs/mcp/beta-layer1/SERVER_API_MANIFEST.json";
import { callSchemas } from "../docs/mcp/beta-layer2/schema/requests";
import { createBetaConfirmationCodec } from "./betaConfirmation";
import { validateBetaPlan, resolveBetaPlanIdentities, publicRosterSchema } from "./betaPlanning";
import { betaRequestSchema, betaResponseSchema } from "../backend/src/mcpBetaApiSchemas";
import { rosterSnapshotSchema } from "../src/domain/trip/tripPersonCloudCreate";
import {
  createRequestBoundary,
  readBoundedBytes,
  readBoundedJson,
} from "../src/data/api/requestBoundary";
import { contentDigest, type ApprovalRequest } from "./mutation";
import type { McpOptions, McpAuthorization } from "./server";
import { listTripsInput, tripInput } from "./contract";

export type BetaBackend = (
  request: {
    method: "GET" | "POST" | "PUT" | "DELETE";
    path: string;
    body?: unknown;
    headers?: Record<string, string>;
  },
  signal: AbortSignal,
) => Promise<Response>;
export const betaCapabilities = registryArtifact.capabilities;

// Public discovery describes the most consequential supported APPLY. These
// hints do not determine write admission, risk level or approval requirements.
const publicWriteEffects = new Map<string, { destructive: boolean; description: string }>([
  ["create_trip", {
    destructive: false,
    description: "Create one Trip.XO trip and its owner membership with a new trip ID. Supply the trip name, dates and ordered destinations.",
  }],
  ["update_trip", {
    destructive: true,
    description: "Replace the trip name, dates or ordered destinations. Supply the current metadata revision and complete before and after values. Preserve unchanged destinations.",
  }],
  ["archive_trip", {
    destructive: true,
    description: "Archive a trip, removing it from active views and suspending ordinary edits. Check the current lifecycle impact, revision and graph hash first.",
  }],
  ["unarchive_trip", {
    destructive: false,
    description: "Return an archived trip to active views and allow ordinary edits under existing permissions. This cannot recover a deleted trip.",
  }],
  ["delete_trip", {
    destructive: true,
    description: "Mark a trip deleted, removing it from normal use. Review the affected records and financial references first. APPLY requires separate Trip.XO approval for this exact operation.",
  }],
  ["update_trip_currency", {
    destructive: true,
    description: "Replace the ledger settlement currency and recalculate dependent values. Original expense amounts retain their currencies. Use the current settings revision and currency preview digest. Finalized settlements block the change. APPLY requires Trip.XO approval.",
  }],
  ["create_trip_item", {
    destructive: false,
    description: "Add one itinerary item to an existing trip. Choose the matching P1–P6 family. A flight record does not book a flight.",
  }],
  ["update_trip_item", {
    destructive: true,
    description: "Edit one existing P1–P6 itinerary item against its current revision. Supplied fields can overwrite text, times or other family-specific details. Read and preserve existing text when appending.",
  }],
  ["hide_trip_item", {
    destructive: true,
    description: "Hide a P1–P6 item from ordinary views. Check all affected IDs and revisions. An exclusive arrangement may also hide its linked booking. Eligible records can be restored separately.",
  }],
  ["restore_trip_item", {
    destructive: false,
    description: "Return eligible hidden P1–P6 itinerary records to their applicable views. Check the affected IDs and revisions first.",
  }],
  ["delete_trip_item", {
    destructive: true,
    description: "Delete an eligible P1–P6 itinerary item after checking the current revision and dependency fingerprint. Review affected records before applying.",
  }],
  ["set_trip_item_visibility", {
    destructive: true,
    description: "Replace the audience of a P1–P6 itinerary item with private, group or selected travellers. This can revoke existing access or reveal details to additional travellers. Check the full intended audience before applying.",
  }],
  ["set_trip_item_participation", {
    destructive: true,
    description: "Replace participation for a P1–P6 itinerary item. Travellers left out of a replacement list can lose their assignment. Trip membership stays unchanged.",
  }],
  ["expense_update", {
    destructive: true,
    description: "Correct an existing expense. Supplied fields can replace the amount, payer or participant split and change balances. Check the current revision and the proposed allocation.",
  }],
  ["expense_valuation", {
    destructive: true,
    description: "Apply an expense valuation that can replace its settlement amount and change the split values. Check the currency, rate and current revision.",
  }],
  ["expense_resolve", {
    destructive: true,
    description: "Resolve a specific expense conflict chain. KEEP_SERVER retains the server version. Other choices can overwrite fields or valuation, confirm deletion or restore the expense. Check the current revision, covered conflicts, chain digest and chosen outcome.",
  }],
  ["expense_unlink", {
    destructive: true,
    description: "Remove an existing expense-to-item link after checking both revisions. The expense and itinerary item remain separate records.",
  }],
]);
function projectPublicRoster(raw: unknown) {
  const { actorAccountId: _actor, ...roster } = rosterSnapshotSchema.parse(raw);
  return publicRosterSchema.parse(roster);
}

const publicSettlementReadSchemas = new Map<string, z.ZodType>([
  ["otr.settlement.list", publicSettlementPageSchema],
  ["otr.settlement.get", publicFinalizedSettlementSchema],
  ["otr.settlement.history", publicSettlementHistoryPageSchema],
  ["otr.settlement.payments.read", publicSettlementPaymentPageSchema],
  ["otr.personal_review.read", publicPersonalSettlementReviewSchema],
]);

function readPublicSettlementResult(capabilityId: string, tripId: unknown, settlementId: unknown, raw: unknown) {
  switch (capabilityId) {
    case "otr.settlement.list": {
      const page = publicSettlementPageSchema.parse(raw);
      if (page.tripId !== tripId || page.items.some(({ journeyId }) => journeyId !== tripId))
        throw Error("MCP_SETTLEMENT_SCOPE_MISMATCH");
      return page;
    }
    case "otr.settlement.get": {
      const settlement = publicFinalizedSettlementSchema.parse(raw);
      if (settlement.id !== settlementId || settlement.journeyId !== tripId)
        throw Error("MCP_SETTLEMENT_SCOPE_MISMATCH");
      return settlement;
    }
    case "otr.settlement.history": {
      const page = publicSettlementHistoryPageSchema.parse(raw);
      if (page.requestedSettlementId !== settlementId ||
        page.items.some((item) => item.journeyId !== tripId || (item.rootSettlementId ?? item.id) !== page.rootSettlementId))
        throw Error("MCP_SETTLEMENT_SCOPE_MISMATCH");
      return page;
    }
    case "otr.settlement.payments.read": {
      const page = publicSettlementPaymentPageSchema.parse(raw);
      if (page.settlementId !== settlementId) throw Error("MCP_SETTLEMENT_SCOPE_MISMATCH");
      return page;
    }
    case "otr.personal_review.read": {
      const review = publicPersonalSettlementReviewSchema.parse(raw);
      if (review.statement.journeyId !== tripId || (review.checkpoint &&
        (review.checkpoint.journeyId !== tripId || review.checkpoint.reviewedStatement.journeyId !== tripId)))
        throw Error("MCP_SETTLEMENT_SCOPE_MISMATCH");
      return review;
    }
  }
}

const frozenGuide = readFileSync(
  new URL("../docs/mcp/beta-layer2/GUIDE.md", import.meta.url),
  "utf8",
);
const riskGuide = readFileSync(
  new URL("../docs/mcp/beta-contract-v1.1/GUIDE.md", import.meta.url),
  "utf8",
);
function guideSections(guide: string) {
  const sections: Record<string, string> = Object.fromEntries(
    [...guide.matchAll(/^## ([^\n]+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  sections.FIELDS = Object.entries(sections)
    .filter(([name]) => name.startsWith("FIELDS."))
    .map(([name, text]) => `## ${name}\n${text}`)
    .join("\n");
  return sections;
}
export const betaGuideInput = z.strictObject({
  section: z.enum(["ALL", "OPERATING", "FIELDS", "CAPABILITIES"]).default("ALL"),
});
const keySchema = z.uuid();
const operationIdentityHint =
  "Use the same UUID for idempotencyKey and the operation identity in call.request.operationId or call.request.envelope.idempotencyKey, when present. Preserve that UUID across PREVIEW, APPLY and recovery.";
const operationKeySchema = keySchema.describe(operationIdentityHint);
const expenseCategoryHint =
  " Use an exact lowercase Ledger category ID: " + EXPENSE_CATEGORIES.join(", ") + ".";
const expenseParticipantSnapshotHint =
  " For participants in the current authorized Trip roster, use each verified ledgerMemberId as memberId. Copy its nonblank displayName into displayNameSnapshot. When the display name is blank, use that same verified ledgerMemberId internally as the snapshot and refer to the person by their role or as an unnamed traveler in the conversation. Never invent a name or substitute an unverified identifier.";
const action = {
  idempotencyKey: operationKeySchema,
  mode: z.enum(["PREVIEW", "APPLY"]).default("PREVIEW"),
  previewDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
};
export type BetaCall = z.infer<(typeof callSchemas)[number]>;
export function parseBetaCall(raw: unknown) {
  const id = z.object({ capabilityId: z.string() }).parse(raw).capabilityId;
  const i = betaCapabilities.findIndex((c) => c.capabilityId === id);
  if (i < 0) throw Error("UNKNOWN_CAPABILITY");
  const c = betaCapabilities[i];
  const call = callSchemas[i].parse(raw);
  // The frozen planning validator and current owning validator must both accept concrete inputs.
  const value = betaRequestSchema(id).parse(
    c.method === "GET" ? call.query : call.request,
  );
  const parsed = { ...call, [c.method === "GET" ? "query" : "request"]: value };
  const request = parsed.request as Record<string, unknown>;
  if (
    request.tripId !== undefined &&
    request.tripId !== parsed.pathParams.tripId &&
    c.path.includes("{tripId}")
  )
    throw Error("TRIP_CONTEXT_MISMATCH");
  return { capability: c, call: parsed };
}
export function betaRequest(raw: unknown, idempotencyKey?: string) {
  const { capability: c, call } = parseBetaCall(raw);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(call.query as Record<string, unknown>)) {
    // The Metadata Reader negotiates its version via the owning manifest header.
    if (c.capabilityId === "otr.trip.get" && k === "formatVersion") continue;
    q.set(k, String(v));
  }
  const path = c.path.replace(/\{(\w+)\}/g, (_, k: string) =>
    encodeURIComponent(call.pathParams[k]),
  );
  const row = manifest.capabilities.find((v) => v.capabilityId === c.capabilityId)!;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(row.headers))
    if (name !== "Idempotency-Key") headers[name] = String(value);
  if (c.capabilityId === "otr.trip.get") headers["OTR-Metadata-Operation-Id"] = crypto.randomUUID();
  if (c.effect === "WRITE") {
    keySchema.parse(idempotencyKey);
    const body = call.request as {
      operationId?: string;
      envelope?: { idempotencyKey: string };
    };
    const bound = body.operationId ?? body.envelope?.idempotencyKey;
    if (bound !== undefined && bound !== idempotencyKey)
      throw Error("OPERATION_IDENTITY_MISMATCH");
    headers["Idempotency-Key"] = idempotencyKey!;
  } else if (idempotencyKey !== undefined) throw Error("READ_HAS_NO_MUTATION_IDENTITY");
  return {
    method: c.method as "GET" | "POST" | "PUT" | "DELETE",
    path: path + (q.size ? "?" + q.toString() : ""),
    headers,
    ...(c.method !== "GET" ? { body: call.request } : {}),
  };
}
const result = (value: Record<string, unknown>, isError = false): CallToolResult => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value,
});
const owningError = z.object({
  error: z.object({ code: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/) }),
});

function responseFailure(status: number, body: unknown) {
  const parsed = owningError.safeParse(body);
  if (parsed.success) return { body, code: parsed.data.error.code };
  const code =
    status === 400 || status === 422 ? "INVALID_PAYLOAD" :
    status === 401 ? "AUTH_REQUIRED" :
    status === 403 ? "FORBIDDEN" :
    status === 404 ? "NOT_FOUND" :
    status === 409 ? "CONFLICT" :
    status === 429 ? "RATE_LIMITED" :
    status >= 500 ? "MCP_REQUEST_UNAVAILABLE" : "REQUEST_REJECTED";
  return { body: { error: { code } }, code };
}

const sparseFlightGuidance = new Map([
  ["request.command", "Use CREATE_SPARSE_FLIGHT for P2 flight creation."],
  ["request.payload.departureDate", "Provide the flight departure date in YYYY-MM-DD format."],
  ["request.payload.participation.mode", "Use WHOLE_GROUP, SELECTED_MEMBERS, or SELF."],
]);

function sparseFlightValidationFailure(error: unknown, call: unknown) {
  if (
    !(error instanceof z.ZodError) || typeof call !== "object" || call === null ||
    !("capabilityId" in call) || call.capabilityId !== "otr.p2.create"
  ) return;

  for (const issue of error.issues) {
    const path = issue.path.map(String).join(".");
    const field = issue.path[0] === "request" ? path : `request.${path}`;
    const guidance = sparseFlightGuidance.get(field);
    if (guidance) return { code: "INVALID_OR_UNAVAILABLE_CALL", field, guidance };
  }
}

function callFailure(error: unknown, sent: boolean, currencyApproval = false) {
  const message = error instanceof Error ? error.message : undefined;
  if (!sent && currencyApproval && error instanceof Error && "status" in error && "code" in error) {
    if (error.status === 409 && error.code === "OPERATION_APPROVAL_STALE_REVISION")
      return { code: "OPERATION_APPROVAL_STALE_REVISION", guidance: "Request a fresh owning Ledger preview." };
    if (error.status === 409 && error.code === "OPERATION_APPROVAL_CONTEXT_CHANGED")
      return { code: "OPERATION_APPROVAL_CONTEXT_CHANGED", guidance: "Use the original approved request and operation ID." };
    if ((error.status === 403 || error.status === 404) &&
        ["OPERATION_APPROVAL_UNAVAILABLE", "OPERATION_APPROVAL_FORBIDDEN", "OPERATION_APPROVAL_NOT_FOUND", "OPERATION_APPROVAL_BINDING_MISMATCH"].includes(String(error.code)))
      return { code: "FIRST_PARTY_APPROVAL_REQUIRED" };
    if (error.status === 410 && error.code === "OPERATION_APPROVAL_EXPIRED_OR_COMPLETED")
      return { code: "OPERATION_APPROVAL_EXPIRED_OR_COMPLETED", guidance: "Check the original operation before requesting another approval." };
    if (error.status === 503 && error.code === "OPERATION_APPROVAL_UNAVAILABLE")
      return { code: "FIRST_PARTY_APPROVAL_UNAVAILABLE" };
  }

  if (!sent && message === "OPERATION_IDENTITY_MISMATCH")
    return { code: message, guidance: operationIdentityHint };
  if (!sent && message === "EXPENSE_CATEGORY_ID_REQUIRED")
    return { code: message, field: "category", allowedValues: EXPENSE_CATEGORIES };
  if (!sent && message === "CORE_START_LOCAL_DATE_REQUIRED")
    return { code: message, field: "request.payload.schedule.start.local_date" };
  if (
    !sent &&
    (message === "CORE_P5_SERVICE_IDENTITY_REQUIRED" ||
      (error instanceof z.ZodError &&
        error.issues.some((issue) => issue.message === "INVALID_TRANSPORT_IDENTITY")))
  )
    return {
      code: "CORE_P5_SERVICE_IDENTITY_REQUIRED",
      fields: p5ServiceIdentityFields.map((field) => "request.payload.service." + field),
    };
  return { code: sent ? "QUERY_ORIGINAL_OPERATION" : "INVALID_OR_UNAVAILABLE_CALL" };
}
function preview(
  auth: McpAuthorization,
  resource: string,
  call: unknown,
  key: string,
  planDigest?: string,
): ApprovalRequest {
  const parsed = parseBetaCall(call);
  const request = betaRequest(parsed.call, key);
  return Object.freeze({
    accountId: auth.accountId,
    ...(auth.managedConsent ? { managedConsent: auth.managedConsent } : {}),
    clientId: auth.clientId ?? "",
    resource,
    operationIds: Object.freeze([key]),
    summary: `${parsed.capability.capabilityId}\n${JSON.stringify(parsed.call)}`,
    digest: contentDigest({
      accountId: auth.accountId,
      clientId: auth.clientId,
      resource,
      call: parsed.call,
      request,
      ...(planDigest ? { planDigest } : {}),
    }),
  });
}
export type FirstPartyApprovalLink = {
  id: string | null;
  state: string;
  url: string | null;
  expiresAt: string | null;
  completed: boolean;
  decisionAt: string | null;
};
export type FirstPartyApprovalPort = {
  prepare(
    approval: ApprovalRequest,
    call: unknown,
    signal: AbortSignal,
  ): Promise<FirstPartyApprovalLink>;
  check(
    approval: ApprovalRequest,
    call: unknown,
    signal: AbortSignal,
  ): Promise<
    FirstPartyApprovalLink & {
      approved: boolean;
      binding: Omit<ApprovalRequest, "summary">;
    }
  >;
};
// Previously linked consumers may retain the original Trip-read tool definitions.
export function adaptLegacyTripRead(bytes: Uint8Array): Uint8Array {
  let rpc;
  try {
    rpc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return bytes;
  }
  if (rpc?.jsonrpc !== "2.0" || rpc.method !== "tools/call") return bytes;
  const tool = rpc.params?.name;
  const args = rpc.params?.arguments;
  const get = tool === "get_trip" ? tripInput.safeParse(args) : undefined;
  const list = tool === "list_trips" ? listTripsInput.safeParse(args) : undefined;
  const call = get?.success
    ? { capabilityId: "otr.trip.get", toolName: tool, pathParams: { tripId: get.data.trip_id }, query: {}, request: {} }
    : list?.success
      ? { capabilityId: "otr.trip.list", toolName: tool, pathParams: {}, query: list.data, request: {} }
      : undefined;
  if (!call) return bytes;
  return Buffer.from(JSON.stringify({ ...rpc, params: { ...rpc.params, arguments: { call } } }));
}

type DiscoveryIdentity = Pick<McpAuthorization, "accountId" | "clientId" | "resource" | "expiresAt">;
const discoveryRequest = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.enum(["initialize", "notifications/initialized", "ping", "tools/list"]),
});

type BetaRpcObservation = {
  method: "tools/list" | "tools/call";
  tool?: string;
  status: number;
  durationMs: number;
};
const observedRpc = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.enum(["tools/list", "tools/call"]),
  params: z.object({ name: z.string().optional() }).optional(),
});

export function createBetaMcpHandler(
  options: Omit<McpOptions, "authorize"> & {
    authorize?: (
      request: Request,
      onStage?: (stage: McpAuthorizationStage) => void,
    ) => ReturnType<NonNullable<McpOptions["authorize"]>>;
    evidence?: (event: BetaEvidence) => void;
    observeRpc?: (event: BetaRpcObservation) => void;
    observeSuccessfulRead?: (authorization: McpAuthorization, signal: AbortSignal) => Promise<void>;
    acceptanceCaptureReady?: (event: BetaEvidence) => boolean;
    preserveCompletedWriteReceipt?: boolean;
    publicCoreAccountReference?: PublicCoreAccountReference;
    legacyTripRead?: boolean;
    discoveryIdentity?: (request: Request) => DiscoveryIdentity | undefined;
    unapproved?: (request: Request, signal: AbortSignal) => Promise<Response | null>;
    attachmentTools?: FileTools;
    fileAudience?: {accountId: string; clientId: string};
    fileDecision?: import("./managedAttachmentConsent").ManagedFiles["readDecision"];
    riskBasedWrites?: boolean;
    requireFirstPartyL3?: boolean;
    riskAdmission?: RiskAdmission;
    operationApproval?: FirstPartyApprovalPort;
    currencyOperationApproval?: FirstPartyApprovalPort;
    operationApprovalCapability?: "otr.trip.update" | "otr.trip.delete" | "otr.trip.currency.update";
    inChatProbe?: ReturnType<typeof createInChatConfirmationProbe>;
  },
) {
  const ordinaryWritePreview =
    options.riskBasedWrites && !options.acceptanceCaptureReady && !options.inChatProbe;
  const observedTools = new Set([
    ...betaCapabilities.map((capability) => capability.toolName),
    "get_otr_operating_guide",
    "validate_otr_plan",
    "resolve_otr_plan_identities",
    "get_otr_account_context",
    "get_otr_capability_schema",
    ...(ordinaryWritePreview ? ["preview_otr_write"] : []),
  ]);
  const ordinaryPreviewGuide =
    "For one ordinary non-destructive L1 write, use preview_otr_write when it is available in the client. When that helper is unavailable, use the original write tool in mode PREVIEW for the same server-validated preview and digest. Use the original write tool with the unchanged call, digest and operation for a subsequent APPLY. Sensitive, destructive and multi-step operations use their existing preview workflow. " +
    operationIdentityHint;
  const isPublicResource = options.resource === publicMcpResource;
  const candidateFiles = !isPublicResource && ordinaryWritePreview ? options.attachmentTools : undefined;
  const publicPaymentInput = createLedgerPaymentRecordRequestSchema.safeExtend({
    instrumentLabel: z.null(),
    notes: z.null().default(null),
  });
  const requestSchemaForResource = (capabilityId: string) =>
    isPublicResource && capabilityId === "otr.expense.payment_record"
      ? publicPaymentInput
      : betaRequestSchema(capabilityId);
  const responseSchemaForResource = (capabilityId: string) => {
    if (isPublicResource && capabilityId === "otr.people.list") return publicRosterSchema;
    if (isPublicResource) {
      const alias = manifest.capabilities.find((row) => row.capabilityId === capabilityId)?.responseSchema;
      const projected = alias && (publicLifecycleSchema(alias) ?? publicCoreReceiptSchema(alias) ?? publicTripResultSchema(alias));
      if (projected) return projected;
      if (capabilityId === "otr.ledger.history") return publicLedgerHistoryPageSchema;
      if (capabilityId === "otr.ledger.export") return publicLedgerExportSchema;
      if (capabilityId === "otr.personal_payment.list") return publicPersonalPaymentListSchema;
      if (capabilityId === "otr.personal_payment.get") return publicPersonalPaymentReadSchema;
    }
    return (isPublicResource ? publicSettlementReadSchemas.get(capabilityId) : undefined) ?? betaResponseSchema(capabilityId);
  };
  const paymentCallShape = z.object({
    capabilityId: z.literal("otr.expense.payment_record"),
    request: z.object({ instrumentLabel: z.unknown(), notes: z.unknown() }).partial(),
  });
  function assertPublicPaymentCall(call: unknown) {
    if (!isPublicResource) return;
    const parsed = paymentCallShape.safeParse(call);
    if (parsed.success && (parsed.data.request.instrumentLabel != null || parsed.data.request.notes != null))
      throw Error("INVALID_PUBLIC_PAYMENT_TEXT");
  }
  const planCalls = z.object({ steps: z.array(z.object({ call: z.unknown() })).max(100) });
  function assertPublicPaymentPlan(plan: unknown) {
    if (!isPublicResource) return;
    const parsed = planCalls.safeParse(plan);
    if (parsed.success) for (const { call } of parsed.data.steps) assertPublicPaymentCall(call);
  }
  const ordinaryGuide = ordinaryWritePreview
    ? riskGuide.replace("## CAPABILITIES", ordinaryPreviewGuide + "\n\n## CAPABILITIES")
    : options.riskBasedWrites ? riskGuide : frozenGuide;
  const paymentInputGuide =
    "For Expense payment evidence in this plugin, provide the recorded amounts and dates. Set instrumentLabel to null and omit notes or set them to null.";
  const mainGuide = isPublicResource
    ? ordinaryGuide.replace("## FIELDS.EXPENSE", "## FIELDS.EXPENSE\n\n" + paymentInputGuide)
    : ordinaryGuide;
  const confirmationCodec = createBetaConfirmationCodec();
  const confirmationSchema = z.strictObject({ approve: z.boolean() });
  const resource = new URL(options.resource);
  if (
    resource.pathname !== "/mcp" ||
    resource.search ||
    resource.hash ||
    resource.username ||
    resource.password ||
    !(
      resource.protocol === "https:" ||
      (resource.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(resource.hostname))
    )
  )
    throw Error("INVALID_MCP_RESOURCE");
  const requestScope = new AsyncLocalStorage<{
    auth: NonNullable<Awaited<ReturnType<NonNullable<McpOptions["authorize"]>>>>;
    boundary: ReturnType<typeof createRequestBoundary>;
  }>();
  const legacy = createBetaLegacySessions();
  const requestContext = () => {
    const value = requestScope.getStore();
    if (!value) throw Error("MCP_REQUEST_CONTEXT_REQUIRED");
    return value;
  };
  const emit = (event: string, data: Record<string, unknown>, capabilityId?: string) => {
    if (!options.evidence) return;
    const { auth } = requestContext();
    try {
      options.evidence({
        event,
        accountId: auth.accountId,
        clientId: auth.clientId!,
        resource: auth.resource,
        capabilityId,
        data,
      });
    } catch {
      /* observation cannot change execution */
    }
  };
  const observeSuccessfulRead = async () => {
    if (!options.observeSuccessfulRead) return;
    const { auth, boundary } = requestContext();
    const observation = createRequestBoundary(250, boundary.signal);
    try {
      await observation.run(() => options.observeSuccessfulRead!(auth, observation.signal));
    } catch {
      // Losing status evidence does not change a validated tool response.
    } finally {
      observation.close();
    }
  };
  const buildServer = (identity?: McpAuthorization) => {
    const files = candidateFiles && identity &&
      (!options.fileAudience || (identity.accountId === options.fileAudience.accountId &&
        identity.clientId === options.fileAudience.clientId)) ? candidateFiles : undefined;
    const guide = files ? mainGuide + "\n\n" + attachmentGuide : mainGuide;
    const sections = guideSections(guide);
    const active = (requireUnexpiredGrant = true) => {
      const { auth, boundary } = requestContext();
      return (
        auth.resource === options.resource &&
        !!auth.clientId &&
        (!requireUnexpiredGrant || auth.expiresAt > Date.now()) &&
        !boundary.signal.aborted &&
        auth.scopes.includes("otr.trips.read")
      );
    };
    const server = new McpServer(
      { name: "otr-mcp-beta", version: "1.0.0" },
      {
        requestState: { verify: (state) => confirmationCodec.verify(state) },
        instructions:
          "Read get_otr_operating_guide (OPERATING, FIELDS, CAPABILITIES) before planning. Plan is intent, never approval. Execute only concrete validated calls. Preserve original operations after UNKNOWN; obtain original receipts and independent readback. Settlement, Personal Payment and Personal Review are read-only.",
      },
    );
    if (files) registerAttachmentTools(server, files, () => ({
      auth: requestContext().auth, signal: requestContext().boundary.signal, active: active(),
    }), options.fileDecision);
    options.inChatProbe?.register(server, () => ({
      auth: requestContext().auth,
      signal: requestContext().boundary.signal,
    }));
    server.registerTool(
      "get_otr_operating_guide",
      {
        inputSchema: betaGuideInput,
        description: options.riskBasedWrites
          ? "Read the current Trip.XO operating guide for authorized business reads and risk-based writes. ALL includes source facts, fields and capability rules."
          : "Read the authoritative Layer 2 Guide; ALL includes source facts, fields and capability rules.",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async (input) => {
        if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
        const text = input.section === "ALL" ? guide : sections[input.section];
        if (text === undefined)
          return result({ error: { code: "GUIDE_SECTION_UNAVAILABLE" } }, true);
        emit("GUIDE_READ", {
          input,
          output: {
            guideVersion: options.riskBasedWrites
              ? "otr.mcp-beta.guide/1.1.0"
              : "otr.mcp-beta.guide/1.0.0",
            section: input.section,
            text,
          },
        });
        return result({
          guideVersion: options.riskBasedWrites
            ? "otr.mcp-beta.guide/1.1.0"
            : "otr.mcp-beta.guide/1.0.0",
          section: input.section,
          text,
        });
      },
    );
    server.registerResource(
      "otr-operating-guide",
      options.riskBasedWrites ? "otr://guide/1.1.0" : "otr://guide/1.0.0",
      { mimeType: "text/markdown" },
      async (uri) => {
        if (!active()) throw Error("AUTH_REQUIRED");
        return {
          contents: [{ uri: uri.href, mimeType: "text/markdown", text: guide }],
        };
      },
    );
    server.registerTool(
      "validate_otr_plan",
      {
        inputSchema: z.strictObject({ plan: z.unknown() }),
        description:
          "Run the original Layer 2 planning validator. A static PASS or CONFIRM step grants no execution authority.",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ plan }) => {
        if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
        try {
          assertPublicPaymentPlan(plan);
          const output =
            options.riskBasedWrites &&
            (plan as { schemaVersion?: string })?.schemaVersion ===
              "otr.mcp-beta.risk-plan/1.1.0"
              ? assessRiskPlan(plan)
              : validateBetaPlan(plan, undefined, undefined, isPublicResource);
          emit("PLAN_VALIDATED", { input: plan, output });
          return result(output);
        } catch {
          return result({ error: { code: "INVALID_PLAN" }, executed: false }, true);
        }
      },
    );
    server.registerTool(
      "resolve_otr_plan_identities",
      {
        inputSchema: z.strictObject({ plan: z.unknown() }),
        description:
          "Resolve validated Plan $identity references to stable Account/intent/step UUIDs. Reuse them across Preview/Apply/recovery and process restarts. This creates no business object or approval; future $result references still need real owning responses.",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ plan }) => {
        if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
        try {
          assertPublicPaymentPlan(plan);
          return result(resolveBetaPlanIdentities(plan, requestContext().auth.accountId, isPublicResource));
        } catch {
          return result({ error: { code: "INVALID_PLAN" }, executed: false }, true);
        }
      },
    );
    server.registerTool(
      "get_otr_account_context",
      {
        inputSchema: z.strictObject({}),
        description: isPublicResource
          ? "Read the verified Resource and scopes for the current connection."
          : "Read the verified current Account/client/resource context; no token or permission elevation.",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async () => {
        if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
        const { accountId, clientId, resource, scopes } = requestContext().auth;
        const output = {
          ...(!isPublicResource && { accountId, clientId }),
          resource,
          scopes: [...scopes],
        };
        emit("ACCOUNT_READ", { input: {}, output });
        const response = active()
          ? result(output)
          : result({ error: { code: "AUTH_REQUIRED" } }, true);
        if (options.observeSuccessfulRead && !response.isError) await observeSuccessfulRead();
        return response;
      },
    );
    server.registerTool(
      "get_otr_capability_schema",
      {
        inputSchema: z.strictObject({
          capabilityId: z.enum(
            betaCapabilities.map((c) => c.capabilityId) as [string, ...string[]],
          ),
        }),
        description:
          "Read current owning request/response schemas for one frozen capability, including the two explicit Layer 3 evidence deltas. Original Zod semantic validation remains mandatory.",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async ({ capabilityId }) => {
        if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
        return result({
          contractVersion: options.riskBasedWrites
            ? "otr.mcp-beta.contract/1.1.0"
            : "otr.mcp-beta.contract/1.0.0",
          integrationDelta: options.riskBasedWrites
            ? "otr.mcp-beta.risk/1.1.0"
            : "otr.mcp-beta.layer3-evidence/1",
          ...(options.riskBasedWrites
            ? {
                authorizationRisk: riskRegistry.capabilities.find(
                  (c) => c.capabilityId === capabilityId,
                ),
                riskPlanSchema: z.toJSONSchema(riskPlanSchema, { io: "input" }),
                planEnforcementVersion: riskRegistry.rules.planEnforcementVersion,
              }
            : {}),
          capabilityId,
          requestSchema: z.toJSONSchema(requestSchemaForResource(capabilityId), {
            io: "input",
          }),
          responseSchema: z.toJSONSchema(
            responseSchemaForResource(capabilityId),
            { io: "input" },
          ),
          semanticValidation:
            "Frozen Layer 2 call schema + current owning Zod refinements; formal Backend ACL/CAS/receipts remain authoritative.",
          ...(options.riskBasedWrites && /^otr\.p5\.(create|update)$/.test(capabilityId)
            ? {
                identityStateVersion: 1,
                storedReadCompatibility:
                  "Approved legacy stored P5/NAME missing facts project as UNKNOWN without rewriting canonical rows, intents or receipts. Only an explicit new service edit versions those unavailable facts; new blank create requests remain invalid.",
                semanticRequirements: [
                  "operator_namespace",
                  ...p5ServiceIdentityFields,
                ].map((field) => ({
                  field: "request.payload.service." + field,
                  requirement:
                    "Owning P5 identity_state version 1 distinguishes KNOWN, UNKNOWN and NOT_APPLICABLE. KNOWN requires a nonempty typed fact; UNKNOWN requires null with its explicit descriptor. NOT_APPLICABLE is permitted only for an explicitly unnumbered service_number. Descriptor omission means legacy complete known facts. Never invent operator/service identity or encode unknown as blanks. Preserve omitted sparse fields and enrich the original Item/service key under current CAS; the owning final graph validates combined facts.",
                })),
              }
            : {}),
          ...(options.riskBasedWrites && /^otr\.expense\.(create|update)$/.test(capabilityId)
            ? {
                semanticRequirements: [{
                  field: capabilityId === "otr.expense.create"
                    ? "request.envelope.patchOrIntent.expense.category"
                    : "request.envelope.patchOrIntent.patch.descriptive.category",
                  requirement: expenseCategoryHint.trim(),
                  allowedValues: EXPENSE_CATEGORIES,
                }],
              }
            : {}),
          ...(options.riskBasedWrites && /^otr\.p[1346]\.create$/.test(capabilityId)
            ? {
                semanticRequirements: [
                  {
                    field: "request.payload.schedule.start.local_date",
                    requirement:
                      "Non-null civil date required by existing Core setSchedule. Ask for a date when not supplied; do not infer it from Trip dates. Time/instant may remain unknown.",
                  },
                  {
                    field: "request.payload.schedule.start",
                    requirement:
                      "When the user gives a calendar date without time or zone, use this complete date-only boundary and replace only local_date with the supplied date. Preserve null clock, instant, zone and provenance fields.",
                    example: coreDateBoundary("2030-04-12"),
                  },
                  {
                    field: "request.payload.schedule.start or request.payload.schedule.end",
                    requirement:
                      "For each user-supplied minute-precision local clock, use this complete authored civil boundary. Replace the example date, clock and zone with the supplied facts. Keep zone_id null if unknown. Keep clock_precision -1, quality ESTIMATED, basis DERIVED_CIVIL and civil_resolution PENDING. Keep instant, offsets, source and interpretation fields null. Use each endpoint's own date, clock and zone. Do not turn a wall clock into an exact instant.",
                    example: coreBoundarySchema.parse({
                      ...coreDateBoundary("2030-04-12"),
                      local_time: "18:00",
                      clock_precision: -1,
                      quality: "ESTIMATED",
                      zone_id: "Pacific/Auckland",
                    }),
                  },
                ],
              }
            : {}),
        });
      },
    );
    if (ordinaryWritePreview) {
      const writeScopes = options.oauth?.authorizationScopes?.write ??
        ["otr.trips.read", "otr.trips.write"];
      server.registerTool(
        "preview_otr_write",
        {
          inputSchema: z.strictObject({
            call: z.unknown().describe("The complete concrete call accepted by the original write tool."),
            idempotencyKey: operationKeySchema,
          }),
          description: "Prepare the exact preview and digest for one ordinary non-destructive Trip.XO write. Read-only validation for a concrete L1 call and its original operation identity. " + operationIdentityHint,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
          _meta: {
            securitySchemes: [{ type: "oauth2", scopes: writeScopes }],
          },
        },
        async (input) => {
          if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
          const { auth } = requestContext();
          if (!auth.scopes.includes("otr.trips.write"))
            return {
              ...result({ error: { code: "WRITE_SCOPE_REQUIRED" } }, true),
              _meta: {
                "mcp/www_authenticate": [
                  `Bearer error="insufficient_scope", scope="${writeScopes.join(" ")}"`,
                ],
              },
            };
          try {
            assertPublicPaymentCall(input.call);
            const { capability, call } = parseBetaCall(input.call);
            const risk = assessBetaRisk(call);
            if (
              capability.effect !== "WRITE" ||
              risk.risk !== "L1_NORMAL_WRITE" ||
              risk.destructive
            )
              return result(
                { outcome: "REJECTED", error: { code: "ORDINARY_PREVIEW_UNAVAILABLE" } },
                true,
              );
            const prepared = preview(auth, options.resource, call, input.idempotencyKey);
            return result({
              outcome: "PREVIEW",
              authorizationRisk: risk,
              capabilityId: capability.capabilityId,
              previewDigest: prepared.digest,
              summary: prepared.summary,
              operationIds: prepared.operationIds,
              call,
            });
          } catch (error) {
            const failure = sparseFlightValidationFailure(error, input.call) ?? callFailure(error, false);
            return result({ outcome: "REJECTED", error: failure }, true);
          }
        },
      );
    }
    const names = [...new Set(betaCapabilities.map((c) => c.toolName))];
    for (const name of names) {
      const entries = betaCapabilities.filter((c) => c.toolName === name);
      const write = entries[0].effect === "WRITE";
      const liveItemQuery =
        options.riskBasedWrites &&
        (name === "list_trip_items" || name === "search_trip_items");
      const variants = entries.map((capability) => {
        const frozenCall = callSchemas[betaCapabilities.indexOf(capability)];
        if (isPublicResource && capability.capabilityId === "otr.expense.payment_record")
          return z.strictObject({ ...frozenCall.shape, request: publicPaymentInput });
        return liveItemQuery
          ? z.strictObject({
              ...frozenCall.shape,
              query: betaRequestSchema(capability.capabilityId),
            })
          : frozenCall;
      });
      const callSchema =
        variants.length === 1
          ? variants[0]
          : z.union(
              variants as [
                (typeof variants)[0],
                (typeof variants)[0],
                ...typeof variants,
              ],
            );
      const inputSchema = z.strictObject({
        call: callSchema,
        ...(write ? action : {}),
        ...(write && options.riskBasedWrites
          ? { executionPlan: riskPlanSchema.optional() }
          : {}),
      });
      const scopes = write ? ["otr.trips.read", "otr.trips.write"] : ["otr.trips.read"];
      const providerScopes =
        (write
          ? options.oauth?.authorizationScopes?.write
          : options.oauth?.authorizationScopes?.read) ?? scopes;
      const publicRateLookup = isPublicResource && name === "fx_lookup";
      const publicEffect = isPublicResource && write ? publicWriteEffects.get(name) : undefined;
      const frozenDescription = descriptions.find((d) => d.toolName === name)!.description;
      const executionDescription = write
        ? frozenDescription.replace(
            "Plan future write only after authorized current Base, exact preview and trusted human confirmation; never execute in Layer2.",
            "The server checks the current revision and records the result of a completed submission.",
          )
        : frozenDescription.replace(
            "Plan future authorized read; never execute in Layer2.",
            "Run this read for current data using the connected Trip.XO Account. The server checks its read authorization and access to the requested data.",
          );
      server.registerTool(
        name,
        {
          inputSchema,
          description:
            (options.riskBasedWrites ? (publicEffect?.description ?? executionDescription) : frozenDescription) +
            (isPublicResource && name === "expense_payment_record" ? " " + paymentInputGuide : "") +
            (publicRateLookup
              ? " A cache miss may fetch public reference rates for the requested currencies and date and record the quote or retry status in the Trip.XO rate cache."
              : "") +
            (liveItemQuery
              ? " Set query.family to the requested family matching the capability ID. Omit unused filters."
              : "") +
            (ordinaryWritePreview && write
              ? " The read-only preview_otr_write tool prepares exact previews for single ordinary L1 writes."
              : "") +
            (options.riskBasedWrites && name === "create_trip_item"
              ? " For P1, P3, P4 and P6 with only a calendar date, schedule.start has the supplied local_date, quality UNKNOWN, basis DERIVED_CIVIL and civil_resolution PENDING. Its other fields are null. For a supplied minute clock, each timed start or end uses its own local_date and HH:MM local_time, clock_precision -1, quality ESTIMATED, basis DERIVED_CIVIL, civil_resolution PENDING, and instant null. Use a supplied IANA zone or null. The complete examples are in get_otr_capability_schema."
              : "") +
            (options.riskBasedWrites &&
            (name === "create_trip_item" || name === "update_trip_item")
              ? " P5 identity_state v1 allows explicit UNKNOWN/null facts and explicitly unnumbered NOT_APPLICABLE service_number; do not invent operator or service facts. Enrich the same Item and opaque service key under current CAS; tentative service facts never imply Booking or Ticket confirmation."
              : "") +
            (options.riskBasedWrites && (name === "expense_create" || name === "expense_update")
              ? expenseParticipantSnapshotHint + expenseCategoryHint
              : "") +
            (isPublicResource && entries.some((entry) => publicCoreReceiptSchema(
              manifest.capabilities.find((row) => row.capabilityId === entry.capabilityId)!.responseSchema,
            ))
              ? " Core receipt SUMMARY contains the original operation and receipt digest, business IDs and revisions. The digest identifies the original receipt. STATUS_ONLY means details are unavailable. After UNKNOWN, query the original operation ID."
              : "") +
            (isPublicResource && name === "read_core_snapshot"
              ? " Account fields are opaque references scoped to the Trip and MCP reader. Use Person and business record IDs where requested."
              : "") +
            (name === "ledger_history"
              ? isPublicResource
                ? " History is discriminated by targetKind. Public Personal Payment history uses a snapshot projection with exact numeric text and no internal account ID."
                : " History is discriminated by targetKind. Personal Payment history preserves original PostgreSQL snapshot JSON text, never an expenseId."
              : name === "get_ledger_operation"
                ? " Completed unresolved typed 409 returns REJECTED with original responseStatus/responseBody; it is not success or UNKNOWN."
                : "") +
            (!options.riskBasedWrites
              ? " Layer 3: use call with exactly the Plan call shape; unresolved references are rejected. Writes default to PREVIEW; APPLY requires its digest and separate trusted human approval. Read owning operation and target afterward."
              : write
                ? " PREVIEW validates the proposed change and returns its digest. APPLY submits the same call with that digest and the original operation. The Trip.XO operating guide covers multi-step requests and recovery. " + operationIdentityHint
                : ""),
          _meta: {
            securitySchemes: [{ type: "oauth2", scopes: providerScopes }],
            capabilityIds: entries.map((c) => c.capabilityId),
            ...(options.riskBasedWrites
              ? {
                  authorizationPolicyVersion: riskRegistry.version,
                  authorizationRisks: entries.map((c) =>
                    riskRegistry.capabilities.find(
                      (r) => r.capabilityId === c.capabilityId,
                    ),
                  ),
                }
              : {}),
          },
          annotations: {
            readOnlyHint: !write && !publicRateLookup,
            destructiveHint: publicEffect?.destructive ?? entries.some((c) =>
              /\.(delete|hide|archive)$/.test(c.capabilityId),
            ),
            idempotentHint: !publicRateLookup,
            openWorldHint: publicRateLookup,
          },
        },
        async (raw: unknown, ctx) => {
          if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
          const input = raw as {
            call: unknown;
            idempotencyKey?: string;
            mode?: string;
            previewDigest?: string;
            executionPlan?: unknown;
          };
          let sent = false;
          let reading = false;
          let backendStatus: number | undefined;
          try {
            assertPublicPaymentCall(input.call);
            assertPublicPaymentPlan(input.executionPlan);
            const { capability: c, call } = parseBetaCall(input.call);
            if (input.mode === "APPLY" && options.inChatProbe)
              return result(
                { outcome: "REJECTED", error: { code: "IN_CHAT_CONFIRMATION_PENDING" } },
                true,
              );
            if (c.toolName !== name) throw Error("TOOL_CAPABILITY_MISMATCH");
            if (!scopes.every((s) => requestContext().auth.scopes.includes(s)))
              return {
                ...result({ error: { code: "WRITE_SCOPE_REQUIRED" } }, true),
                _meta: {
                  "mcp/www_authenticate": [
                    `Bearer error="insufficient_scope", scope="${providerScopes.join(" ")}"`,
                  ],
                },
              };
            const captureReady = () => {
              const auth = requestContext().auth;
              return (
                !options.acceptanceCaptureReady ||
                (typeof auth.clientId === "string" &&
                  options.acceptanceCaptureReady({
                    event: "TOOL_CALL",
                    accountId: auth.accountId,
                    clientId: auth.clientId,
                    resource: auth.resource,
                    capabilityId: c.capabilityId,
                    data: {
                      call,
                      idempotencyKey: input.idempotencyKey,
                      hasExecutionPlan: input.executionPlan !== undefined,
                    },
                  }))
              );
            };
            const captureUnavailable = () =>
              result(
                {
                  outcome: "UNAVAILABLE",
                  error: { code: "ACCEPTANCE_CAPTURE_NOT_READY" },
                  executed: false,
                },
                true,
              );
            if (write && !captureReady()) return captureUnavailable();
            let risk = options.riskBasedWrites ? assessBetaRisk(call) : undefined;
            let directWrite =
              !!risk && ["L1_NORMAL_WRITE", "L2_SENSITIVE_WRITE"].includes(risk.risk);
            const operation = write ? input.idempotencyKey : undefined;
            const downstream = betaRequest(call, operation);
            const execution =
              write && input.executionPlan !== undefined
                ? bindRiskExecutionPlan(input.executionPlan, call)
                : undefined;
            emit(
              "TOOL_CALL",
              {
                toolName: name,
                call,
                mode: write ? (input.mode ?? "PREVIEW") : "READ",
                operationId: operation,
                previewDigest: input.previewDigest,
              },
              c.capabilityId,
            );
            if (write) {
              const approved = preview(
                requestContext().auth,
                options.resource,
                call,
                operation!,
                execution?.digest,
              );
              const { managedConsent: _privateConsent, ...recordableApproval } = approved;
              if (
                execution?.assessment.risk === "L3_HIGH_IMPACT_WRITE" &&
                execution.operations.length > 1
              ) {
                if (execution.assessment.multipleDestructiveTargets) {
                  if (!options.riskAdmission) throw Error("PLAN_FENCE_UNAVAILABLE");
                  const fenced = await requestContext().boundary.run(() =>
                    options.riskAdmission!(
                      "REGISTER_PLAN",
                      {
                        ...approved,
                        digest: execution.digest,
                        operationIds: execution.operations,
                      },
                      execution.plan,
                      requestContext().boundary.signal,
                    ),
                  );
                  if (fenced.risk !== "L3_HIGH_IMPACT_WRITE" || fenced.reserved)
                    throw Error("PLAN_FENCE_INVALID");
                }
                const blocked = {
                  outcome: "NEEDS_CONFIRMATION",
                  error: { code: "WHOLE_PLAN_TRUSTED_APPROVAL_REQUIRED" },
                  authorizationRisk: execution.assessment,
                  executed: false,
                  approvalGranted: false,
                };
                emit(
                  "PLAN_EXECUTION_BLOCKED",
                  {
                    call,
                    plan: execution.plan,
                    planDigest: execution.digest,
                    output: blocked,
                  },
                  c.capabilityId,
                );
                return result(blocked, true);
              }
              if (risk?.destructive && risk.risk !== "L3_HIGH_IMPACT_WRITE") {
                if (!options.riskAdmission)
                  return result(
                    {
                      outcome: "REJECTED",
                      error: { code: "DESTRUCTIVE_RISK_ADMISSION_REQUIRED" },
                    },
                    true,
                  );
                const admission = await requestContext().boundary.run(() =>
                  options.riskAdmission!(
                    "ASSESS",
                    approved,
                    call,
                    requestContext().boundary.signal,
                  ),
                );
                if (admission.risk === "L3_HIGH_IMPACT_WRITE") {
                  risk = {
                    ...risk,
                    risk: "L3_HIGH_IMPACT_WRITE",
                    requiresTrustedConfirmation: true,
                    reasons: [
                      ...risk.reasons,
                      "Aggregate destructive targets require trusted approval",
                    ],
                  };
                  directWrite = false;
                  if (input.mode === "APPLY") {
                    const blocked = {
                      outcome: "NEEDS_CONFIRMATION",
                      authorizationRisk: risk,
                      error: { code: "AGGREGATE_TRUSTED_APPROVAL_REQUIRED" },
                      executed: false,
                      approvalGranted: false,
                    };
                    emit(
                      "RISK_ADMISSION_BLOCKED",
                      { call, phase: "ASSESS", output: blocked },
                      c.capabilityId,
                    );
                    return result(blocked, true);
                  }
                }
              }
              const approvalPort = c.capabilityId === "otr.trip.currency.update"
                ? options.currencyOperationApproval : undefined;
              const firstParty = directWrite ? undefined : approvalPort ??
                (c.capabilityId === (options.operationApprovalCapability ?? "otr.trip.update")
                  ? options.operationApproval : undefined);
              if (options.requireFirstPartyL3 && risk?.risk === "L3_HIGH_IMPACT_WRITE" &&
                  !firstParty && input.mode === "APPLY")
                return result({
                  outcome: "NEEDS_CONFIRMATION",
                  capabilityId: c.capabilityId,
                  error: { code: "FIRST_PARTY_APPROVAL_UNAVAILABLE" },
                  executed: false,
                }, true);
              if (input.mode !== "APPLY") {
                const approvalLink = firstParty
                  ? await requestContext().boundary.run(() =>
                      firstParty.prepare(
                        approved,
                        call,
                        requestContext().boundary.signal,
                      ),
                    )
                  : undefined;
                emit(
                  "PREVIEW",
                  {
                    call,
                    approval: recordableApproval,
                    verifiedGrantExpiresAt: requestContext().auth.expiresAt,
                    verifiedGrantScopes: requestContext().auth.scopes,
                    ...(approvalLink ? { firstParty: approvalLink } : {}),
                  },
                  c.capabilityId,
                );
                return result({
                  outcome: "PREVIEW",
                  ...(risk ? { authorizationRisk: risk } : {}),
                  capabilityId: c.capabilityId,
                  previewDigest: approved.digest,
                  summary: approved.summary,
                  operationIds: approved.operationIds,
                  call,
                  ...(approvalLink
                    ? { approval: approvalLink, confirmationChannel: "OTR_FIRST_PARTY" }
                    : {}),
                });
              }
              if (input.previewDigest !== approved.digest)
                return result(
                  {
                    outcome: directWrite ? "NEEDS_PREVIEW" : "NEEDS_CONFIRMATION",
                    capabilityId: c.capabilityId,
                  },
                  true,
                );
              if (risk?.destructive && directWrite) {
                const admission = await requestContext().boundary.run(() =>
                  options.riskAdmission!(
                    "RESERVE",
                    approved,
                    call,
                    requestContext().boundary.signal,
                  ),
                );
                if (admission.risk !== "L2_SENSITIVE_WRITE" || !admission.reserved) {
                  const blocked = {
                    outcome: "NEEDS_CONFIRMATION",
                    error: { code: "AGGREGATE_TRUSTED_APPROVAL_REQUIRED" },
                    executed: false,
                    approvalGranted: false,
                  };
                  emit(
                    "RISK_ADMISSION_BLOCKED",
                    { call, phase: "RESERVE", output: blocked },
                    c.capabilityId,
                  );
                  return result(blocked, true);
                }
              }
              let allowed: boolean;
              if (directWrite) {
                allowed = true;
                emit(
                  "RISK_WRITE_AUTHORIZED",
                  {
                    call,
                    authorizationRisk: risk,
                    authorizationBasis:
                      "CURRENT_OAUTH_WRITE_SCOPE_AND_OWNING_ACL_CAS_VALIDATION",
                  },
                  c.capabilityId,
                );
              } else if (firstParty) {
                const checked = await requestContext().boundary.run(() =>
                  firstParty.check(approved, call, requestContext().boundary.signal),
                );
                const matches =
                  checked.binding.accountId === approved.accountId &&
                  checked.binding.clientId === approved.clientId &&
                  checked.binding.resource === approved.resource &&
                  checked.binding.digest === approved.digest &&
                  JSON.stringify(checked.binding.operationIds) ===
                    JSON.stringify(approved.operationIds);
                if (
                  !checked.approved ||
                  checked.state !== "APPROVED" ||
                  !checked.decisionAt ||
                  !matches ||
                  !checked.id ||
                  !(Date.parse(checked.expiresAt ?? "") > Date.now())
                )
                  return result(
                    {
                      outcome: "NEEDS_CONFIRMATION",
                      capabilityId: c.capabilityId,
                      error: { code: "FIRST_PARTY_APPROVAL_REQUIRED" },
                      approval: checked,
                    },
                    true,
                  );
                allowed = true;
                emit(
                  "CONFIRM_BOUND_ACCEPTED",
                  {
                    call,
                    approval: recordableApproval,
                    verifiedBinding: checked.binding,
                    approvalId: checked.id,
                    decisionAt: checked.decisionAt,
                    expiresAt: checked.expiresAt,
                    protocol: "FIRST_PARTY_OPERATION_APPROVAL",
                  },
                  c.capabilityId,
                );
              } else if (options.confirm)
                allowed = await requestContext().boundary.run(() =>
                  options.confirm!(approved, requestContext().boundary.signal),
                );
              else {
                if (!ctx.mcpReq.envelope && !ctx.sessionId)
                  return result(
                    {
                      outcome: "REJECTED",
                      error: {
                        code: "CONFIRMATION_PROTOCOL_REQUIRED",
                        supportedProtocol: "2026-07-28",
                      },
                    },
                    true,
                  );
                const state =
                  ctx.mcpReq.requestState<ReturnType<typeof confirmationCodec.verify>>();
                if (
                  state &&
                  (state.digest !== approved.digest ||
                    state.accountId !== approved.accountId ||
                    state.clientId !== approved.clientId ||
                    state.resource !== approved.resource ||
                    JSON.stringify(state.operationIds) !==
                      JSON.stringify(approved.operationIds))
                )
                  return result(
                    {
                      outcome: "REJECTED",
                      error: { code: "CONFIRMATION_BINDING_MISMATCH" },
                    },
                    true,
                  );
                const response = inputResponse(
                  ctx.mcpReq.inputResponses,
                  "approveMutation",
                );
                if (state && response.kind === "elicit" && response.action !== "accept")
                  return result(
                    { outcome: "REJECTED", error: { code: "USER_DECLINED" } },
                    true,
                  );
                const answer = acceptedContent(
                  ctx.mcpReq.inputResponses,
                  "approveMutation",
                  confirmationSchema,
                );
                if (!state || !answer) {
                  emit(
                    "CONFIRM_REQUESTED",
                    { call, approval: recordableApproval, protocol: "STANDARD_MCP_ELICITATION" },
                    c.capabilityId,
                  );
                  return inputRequired({
                    requestState: confirmationCodec.mint(
                      approved,
                      Math.min(requestContext().auth.expiresAt, Date.now() + 300000),
                    ),
                    inputRequests: {
                      approveMutation: inputRequired.elicit({
                        message: approved.summary,
                        requestedSchema: {
                          type: "object",
                          properties: {
                            approve: {
                              type: "boolean",
                              title: t("mcp.confirmExactChanges"),
                            },
                          },
                          required: ["approve"],
                        },
                      }),
                    },
                  });
                }
                allowed = answer.approve === true;
                if (allowed)
                  emit(
                    "CONFIRM_BOUND_ACCEPTED",
                    {
                      call,
                      approval: recordableApproval,
                      verifiedBinding: state,
                      protocol: "STANDARD_MCP_ELICITATION",
                    },
                    c.capabilityId,
                  );
              }
              if (!allowed)
                return result(
                  { outcome: "REJECTED", error: { code: "USER_DECLINED" } },
                  true,
                );
            }
            if (!active()) return result({ error: { code: "AUTH_REQUIRED" } }, true);
            if (!requestContext().auth.betaBackend)
              return result(
                { error: { code: "ACCOUNT_BOUND_BACKEND_UNAVAILABLE" } },
                true,
              );
            if (write)
              emit(
                "APPLY_DISPATCHED",
                { call, operationId: operation, downstream },
                c.capabilityId,
              );
            if (write && !captureReady()) return captureUnavailable();
            sent = write;
            reading = !write;
            const response = await requestContext().boundary.run(() =>
              requestContext().auth.betaBackend!(
                downstream,
                requestContext().boundary.signal,
              ),
            );
            backendStatus = response.status;
            const readBody = readBoundedJson(response, 8388608, requestContext().boundary);
            // Proxy and ingress failures can have empty or non-JSON bodies.
            const rawBody = response.ok ? await readBody : await readBody.catch(() => undefined);
            const projectLedger = isPublicResource && (
              c.capabilityId.startsWith("otr.expense.") ||
              c.capabilityId === "otr.ledger.operation.get" ||
              c.capabilityId === "otr.ledger.export" ||
              c.capabilityId === "otr.ledger.history"
            );
            const projectRoster = isPublicResource && response.ok && c.capabilityId === "otr.people.list";
            const publicHistory = isPublicResource && response.ok && c.capabilityId === "otr.ledger.history";
            if (publicHistory) {
              const history = publicLedgerHistoryPageSchema.parse(rawBody);
              // parseBetaCall has already validated this capability's concrete query.
              const query = call.query as Pick<typeof history, "targetKind" | "targetId">;
              if (history.targetKind !== query.targetKind || history.targetId !== query.targetId)
                throw Error("MCP_LEDGER_HISTORY_SCOPE_MISMATCH");
            }
            const publicPaymentRead = isPublicResource && response.ok &&
              (c.capabilityId === "otr.personal_payment.list" || c.capabilityId === "otr.personal_payment.get");
            if (publicPaymentRead) {
              const records = c.capabilityId === "otr.personal_payment.get"
                ? publicPersonalPaymentReadSchema.parse(rawBody)
                : publicPersonalPaymentListSchema.parse(rawBody);
              const payments = "record" in records ? [records.record] : records.payments;
              const tripId = call.pathParams.tripId;
              const ids = new Set(payments.map(({ id }) => id));
              if (
                ("record" in records && records.record.id !== call.pathParams.paymentId) ||
                payments.some(({ journeyId }) => journeyId !== tripId) ||
                records.projections?.some(({ journeyId, paymentId }) => journeyId !== tripId || !ids.has(paymentId))
              ) throw Error("MCP_PERSONAL_PAYMENT_SCOPE_MISMATCH");
            }
            const publicExport = isPublicResource && response.ok && c.capabilityId === "otr.ledger.export";
            if (publicExport) {
              const data = publicLedgerExportSchema.parse(rawBody);
              const query = call.query as { scope: typeof data.scope; targetId?: string };
              if (data.tripId !== call.pathParams.tripId || data.scope !== query.scope ||
                data.rows.some(({ id }) => query.targetId !== undefined && id !== query.targetId))
                throw Error("MCP_LEDGER_EXPORT_SCOPE_MISMATCH");
              if (
                (data.scope === "PERSONAL_PAYMENTS" || data.scope === "SETTLEMENT") &&
                data.rows.some(({ journeyId }) => journeyId !== data.tripId)
              ) throw Error("MCP_LEDGER_EXPORT_SCOPE_MISMATCH");
            }
            const publicSettlement = isPublicResource && response.ok
              ? readPublicSettlementResult(c.capabilityId, call.pathParams.tripId, call.pathParams.settlementId, rawBody)
              : undefined;
            const publicCoreRead = isPublicResource && c.capabilityId === "otr.core.collection.read";
            let publicCore: unknown;
            if (publicCoreRead) {
              if (response.ok) {
                if (!options.publicCoreAccountReference) throw Error("MCP_PUBLIC_CORE_REFERENCE_UNAVAILABLE");
                publicCore = await projectPublicCoreCollection(
                  rawBody,
                  requestContext().auth.accountId,
                  z.uuid().parse(call.pathParams.tripId),
                  options.publicCoreAccountReference,
                );
              } else {
                publicCore = { error: { code: responseFailure(response.status, rawBody).code } };
              }
            }
            const responseAlias = manifest.capabilities.find((row) => row.capabilityId === c.capabilityId)!.responseSchema;
            const publicTripResult = isPublicResource && publicTripResultSchema(responseAlias);
            const tripResultBody = publicTripResult
              ? response.ok
                ? projectPublicTripResult(responseAlias, rawBody, {
                  accountId: requestContext().auth.accountId,
                  tripId: call.pathParams.tripId,
                  itemId: call.pathParams.itemId,
                  itemFamily: c.family,
                  accountReference: options.publicCoreAccountReference,
                  operationId: operation ?? call.pathParams.operationId,
                  submitted: downstream.body,
                })
                : { error: { code: responseFailure(response.status, rawBody).code } }
              : undefined;
            const publicCoreReceipt = isPublicResource && publicCoreReceiptSchema(responseAlias);
            const coreReceiptBody = publicCoreReceipt
              ? response.ok
                ? await projectPublicCoreReceipt(responseAlias, rawBody, {
                  accountId: requestContext().auth.accountId,
                  tripId: call.pathParams.tripId,
                  operationId: operation ?? call.pathParams.operationId,
                  submitted: downstream.body,
                })
                : { error: { code: responseFailure(response.status, rawBody).code } }
              : undefined;
            const publicLifecycle = isPublicResource && publicLifecycleSchema(responseAlias);
            const lifecycle = publicLifecycle && (response.ok || (write && [409, 422].includes(response.status)))
              ? projectPublicLifecycle(responseAlias, rawBody, response.status, {
                accountId: requestContext().auth.accountId,
                tripId: call.pathParams.tripId,
                itemId: call.pathParams.itemId,
                family: (call.query as { family?: string }).family,
                operationId: operation ?? call.pathParams.operationId,
                submitted: downstream.body,
              })
              : undefined;
            const lifecycleBody = publicLifecycle
              ? lifecycle ?? { error: { code: responseFailure(response.status, rawBody).code } }
              : undefined;
            const body = publicCore ?? coreReceiptBody ?? tripResultBody ?? lifecycleBody ?? publicSettlement ?? (projectRoster
              ? projectPublicRoster(rawBody)
              : projectLedger ? projectPublicMcpLedgerResult(rawBody) : rawBody);
            emit(
              "SERVER_RESPONSE",
              {
                call,
                operationId: operation,
                httpStatus: response.status,
                originalBody: body,
              },
              c.capabilityId,
            );
            const recovery = {
              capabilityId: c.capabilityId,
              idempotencyKey: operation ?? null,
              call,
            };
            const metadataLeaseBusy =
              write && options.preserveCompletedWriteReceipt &&
              c.capabilityId === "otr.trip.update" && response.status === 503 &&
              z.object({ error: z.object({ code: z.literal("TRIP_METADATA_LEASE_BUSY") }) })
                .safeParse(body).success;
            const owningDecision =
              write &&
              options.preserveCompletedWriteReceipt &&
              (response.ok || metadataLeaseBusy || lifecycle !== undefined ||
                (response.status === 401 &&
                  z
                    .object({
                      error: z.object({ code: z.literal("MCP_WRITE_ADMISSION_DENIED") }),
                    })
                    .safeParse(body).success));
            if (!active(!owningDecision))
              return result(
                {
                  outcome: write ? "UNKNOWN" : "UNAVAILABLE",
                  error: { code: "AUTH_REQUIRED" },
                  ...(write ? { recovery } : {}),
                },
                true,
              );
            if (!response.ok) {
              const failure = responseFailure(response.status, body);
              return result(
                {
                  outcome:
                    write && response.status >= 500 && !metadataLeaseBusy
                      ? "UNKNOWN"
                      : response.status === 409
                        ? "CONFLICT"
                        : (response.status >= 500 && !metadataLeaseBusy) || response.status === 429
                          ? "UNAVAILABLE"
                          : "REJECTED",
                  httpStatus: response.status,
                  error: lifecycle ?? failure.body,
                  error_code: lifecycle && response.status === 422 ? "REQUEST_REJECTED" : failure.code,
                  ...(write ? { recovery } : {}),
                },
                true,
              );
            }
            // Preserve validation of the owning response and validate the public projection.
            const responseSchema = responseSchemaForResource(c.capabilityId);
            if (!projectRoster && !publicHistory && !publicPaymentRead && !publicExport && !publicSettlement && !publicCoreRead && !publicCoreReceipt && !publicLifecycle && !publicTripResult)
              responseSchema.parse(rawBody);
            if (projectLedger) responseSchema.parse(body);
            if (!write && options.observeSuccessfulRead) await observeSuccessfulRead();
            return result({
              outcome: "SERVER_RESPONSE",
              capabilityId: c.capabilityId,
              httpStatus: response.status,
              result: body,
            });
          } catch (error) {
            const failure = reading
              ? { code: backendStatus === undefined ? "MCP_REQUEST_UNAVAILABLE" : "MCP_INVALID_BACKEND_RESPONSE" }
              : callFailure(error, sent, name === "update_trip_currency");
            return result(
              {
                outcome: sent ? "UNKNOWN" : reading ? "UNAVAILABLE" : "REJECTED",
                error: failure,
                ...((reading || sent) ? { error_code: failure.code } : {}),
                ...(backendStatus === undefined ? {} : { httpStatus: backendStatus }),
                ...(sent
                  ? {
                      recovery: {
                        call: input.call,
                        idempotencyKey: input.idempotencyKey,
                      },
                    }
                  : {}),
              },
              true,
            );
          }
        },
      );
    }
    return server;
  };
  const handler = async (
    request: Request,
    onUnavailable?: (stage: McpFailureStage) => void,
  ): Promise<Response> => {
    const meta = options.oauth?.handle(request);
    if (meta) return meta;
    const challenge = options.oauth?.challenge ?? "Bearer";
    const reply = (status: number, code: string, invalidBearer = false) =>
      Response.json(
        { error: { code } },
        {
          status,
          headers: {
            "Cache-Control": "private, no-store",
            Vary: "Authorization",
            ...(status === 401
              ? {
                  "WWW-Authenticate": invalidBearer
                    ? `${challenge}${options.oauth ? ", " : " "}error="invalid_token"`
                    : challenge,
                }
              : {}),
          },
        },
      );
    if (request.url !== options.resource) return reply(404, "NOT_FOUND");
    if (!["POST", "GET", "DELETE"].includes(request.method))
      return reply(405, "METHOD_NOT_ALLOWED");
    const boundary = createRequestBoundary(55000, request.signal);
    let server: McpServer | undefined;
    let retainedBoundary = false;
    const started = performance.now();
    let observation: Pick<BetaRpcObservation, "method" | "tool"> | undefined;
    let observedStatus = 503;
    let stage: McpFailureStage = "authorize";
    const reportUnavailable = (failure: McpFailureStage) => {
      try { onUnavailable?.(failure); } catch { /* Best-effort diagnostics. */ }
    };
    try {
      const verified = await boundary.run(async () => options.authorize?.(request, (next) => {
        stage = next;
      }));
      const auth = verified &&
        verified.resource === options.resource &&
        verified.clientId &&
        verified.expiresAt > Date.now() &&
        verified.scopes.includes("otr.trips.read") ? verified : undefined;
      const invalidBearer = !verified && ["jwt", "issuer"].includes(stage);
      stage = "request_body";
      const discovery = !auth && request.method === "POST" ? options.discoveryIdentity?.(request) : undefined;
      const transportIdentity = auth ?? (
        discovery?.resource === options.resource && discovery.clientId && discovery.expiresAt > Date.now() &&
        discoveryRequest.safeParse(await readBoundedJson(new Response(request.clone().body), 16384, boundary)
          .catch(() => undefined)).success ? discovery : undefined
      );
      if (!transportIdentity) {
        stage = "challenge";
        return (await options.unapproved?.(request, boundary.signal)) ??
          reply(401, "AUTH_REQUIRED", invalidBearer);
      }
      const bytes =
        request.method === "POST"
          ? await readBoundedBytes(request, 1048576, boundary)
          : undefined;
      if (options.observeRpc && bytes) {
        try {
          const parsed = observedRpc.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
          if (parsed.success) {
            const { method, params } = parsed.data;
            if (method === "tools/list") observation = { method };
            else if (auth && params?.name && observedTools.has(params.name))
              observation = { method, tool: params.name };
          }
        } catch {
          /* The SDK owns JSON-RPC validation. */
        }
      }
      const wireBytes = bytes && options.legacyTripRead ? adaptLegacyTripRead(bytes) : bytes;
      const headers = new Headers(request.headers);
      if (wireBytes && wireBytes !== bytes) headers.set("content-length", String(wireBytes.byteLength));
      const wireRequest = new Request(request.url, {
        method: request.method,
        headers,
        ...(wireBytes ? { body: Buffer.from(wireBytes) } : {}),
        signal: boundary.signal,
      });
      stage = "transport";
      const dispatch = async () => {
        if (auth && options.evidence && bytes) {
          try {
            const rpc = JSON.parse(new TextDecoder().decode(bytes));
            const meta = rpc?.params?._meta;
            const modern = meta?.["io.modelcontextprotocol/clientCapabilities"];
            const declared =
              modern ??
              (rpc?.method === "initialize" ? rpc?.params?.capabilities : undefined);
            const elicitation = declared?.elicitation;
            emit("CLIENT_CAPABILITIES", {
              source:
                modern !== undefined
                  ? "MODERN_REQUEST_META"
                  : declared !== undefined
                    ? "INITIALIZE"
                    : "ABSENT_ON_THIS_REQUEST",
              protocol: String(
                meta?.["io.modelcontextprotocol/protocolVersion"] ??
                  rpc?.params?.protocolVersion ??
                  wireRequest.headers.get("MCP-Protocol-Version") ??
                  "",
              ).slice(0, 64),
              declarationFound: declared !== undefined,
              uiExtension: declared?.extensions?.["io.modelcontextprotocol/ui"] ?? null,
              elicitationPresent: !!elicitation && typeof elicitation === "object",
              formExplicit: !!elicitation?.form && typeof elicitation.form === "object",
              formImplicit:
                !!elicitation &&
                typeof elicitation === "object" &&
                Object.keys(elicitation).length === 0,
              urlExplicit: !!elicitation?.url && typeof elicitation.url === "object",
            });
          } catch {
            /* malformed negotiation evidence cannot change request handling */
          }
        }
        const legacyResponse = await legacy.handle(wireRequest, transportIdentity, () => buildServer(auth));
        if (legacyResponse) {
          retainedBoundary = true;
          const reader = legacyResponse.body?.getReader();
          if (!reader) {
            boundary.close();
            return legacyResponse;
          }
          const body = new ReadableStream<Uint8Array>({
            async pull(controller) {
              try {
                const next = await boundary.run(() => reader.read());
                if (next.done) {
                  controller.close();
                  boundary.close();
                } else controller.enqueue(next.value);
              } catch (error) {
                controller.error(error);
                boundary.close();
                await reader.cancel().catch(() => undefined);
              }
            },
            async cancel(reason) {
              boundary.close();
              await reader.cancel(reason);
            },
          });
          return new Response(body, {
            status: legacyResponse.status,
            headers: {
              ...Object.fromEntries(legacyResponse.headers),
              "Cache-Control": "private, no-store",
              Vary: "Authorization",
            },
          });
        }
        if (request.method !== "POST") return reply(405, "METHOD_NOT_ALLOWED");
        server = buildServer(auth);
        const sdkHandler = createSdkMcpHandler(() => server!, {
          responseMode: "auto",
          maxRequestBodySize: 1048576,
          onerror: () => reportUnavailable("transport"),
        });
        const response = await boundary.run(() => sdkHandler.fetch(wireRequest));
        const body = await boundary.run(() => response.arrayBuffer());
        return new Response(body, {
          status: response.status,
          headers: {
            ...Object.fromEntries(response.headers),
            "Cache-Control": "private, no-store",
            Vary: "Authorization",
          },
        });
      };
      // A verified pending session can load descriptors. It has no business-call context.
      const response = await (auth ? requestScope.run({ auth, boundary }, dispatch) : dispatch());
      observedStatus = response.status;
      return response;
    } catch {
      observedStatus = boundary.signal.aborted ? 504 : 503;
      reportUnavailable(stage);
      return reply(observedStatus, "MCP_REQUEST_UNAVAILABLE");
    } finally {
      if (observation) {
        try {
          options.observeRpc?.({
            ...observation,
            status: observedStatus,
            durationMs: Math.round(performance.now() - started),
          });
        } catch {
          /* Observation cannot change request handling. */
        }
      }
      try { await server?.close(); } catch { reportUnavailable("transport"); }
      if (!retainedBoundary) boundary.close();
    }
  };
  return Object.assign(handler, { close: () => legacy.close() });
}
