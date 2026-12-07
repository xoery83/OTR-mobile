import { ZodError } from "zod";
import {
  createRequestBoundary,
  readBoundedJson,
} from "../../src/data/api/requestBoundary";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import { directedAccountJoinIndexSchema, directedAccountAcceptHeader, pendingClaimPreviewInputSchema, claimResolutionRequestViewSchema, claimResolutionRequestIndexSchema, claimCreatePersonContextSchema, type ClaimResolutionAuthority } from "../../src/data/api/claimResolutionContracts";
import { claimProvisionalViewSchema } from "../../src/data/api/claimProvisionalContracts";
import {
  createClaimResolutionAdapter,
  ClaimResolutionReadUnavailable,
  type ClaimResolutionFailureStage,
} from "./tripClaimResolutionAdapter";
import { isNormalAccount, type AuthenticatedAccount } from "./authAccountQualification";

const reply = (status: number, body: unknown) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
  });
const failure = (status: number, code: string) => reply(status, { error: { code } });

export type ClaimResolutionLog = {
  action: "preview" | "execute" | "recovery";
  failure: ClaimResolutionFailureStage | "closed" | "disconnected" | "unavailable";
  disconnected?: true;
};

// Mounted through the existing normal Auth getUser gateway; absent composition remains CLOSED.
export async function tripClaimResolutionBoundary(
  request: Request,
  user: AuthenticatedAccount,
  authority?: ClaimResolutionAuthority,
  ensureClaimantProfile?: (signal: AbortSignal) => Promise<void>,
  observe?: (event: ClaimResolutionLog) => void,
) {
  if (!isNormalAccount(user))
    return failure(403, "CLAIM_RESOLUTION_NORMAL_ACCOUNT_REQUIRED");
  const url = new URL(request.url);
  const index = /^\/v2\/trips\/([^/]+)\/claim-requests$/.exec(url.pathname);
  if (index) {
    const trip = coreUuid.safeParse(index[1]);
    const cursor = url.searchParams.get("after");
    const view = url.searchParams.get("view");
    if (!trip.success || [...url.searchParams.keys()].some(key => key !== "after" && key !== "view") ||
        url.searchParams.getAll("view").length > 1 || (view !== null && view !== "directed-joins") ||
        url.searchParams.getAll("after").length > 1 || (cursor !== null && !coreUuid.safeParse(cursor).success))
      return failure(400, "CLAIM_RESOLUTION_INVALID");
    if (request.method !== "GET") return failure(405, "METHOD_NOT_ALLOWED");
    const list = view === "directed-joins" ? authority?.listDirectedAccountJoins : authority?.listRequests;
    if (!list) return failure(503, "CLAIM_RESOLUTION_CLOSED");
    if (request.signal.aborted) return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
    try {
      const schema = view === "directed-joins" ? directedAccountJoinIndexSchema : claimResolutionRequestIndexSchema;
      const parsed = schema.nullable().safeParse(await list({ actorAccountId: user.id, tripId: trip.data }, cursor));
      if (!parsed.success || request.signal.aborted) return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
      if (!parsed.data) return failure(403, "CLAIM_REQUEST_NOT_VISIBLE");
      if (parsed.data.accountId !== user.id || parsed.data.tripId !== trip.data) return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
      return reply(200, parsed.data);
    } catch { return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE"); }
  }
  const read = /^\/v2\/trips\/([^/]+)\/claim-requests\/([^/]+)(\/(?:decision-view|create-person-context|provisional))?$/.exec(url.pathname);
  const write = /^\/v2\/trips\/([^/]+)\/claim-request-operations(\/recovery)?$/.exec(
    url.pathname,
  );
  const preview = read?.[2] === "preview" && !read[3];
  const trip = coreUuid.safeParse(read?.[1] ?? write?.[1]);
  const requestId = !preview && read ? coreUuid.safeParse(read[2]) : null;
  if (
    url.search ||
    (!read && !write) ||
    !trip.success ||
    (requestId && !requestId.success)
  )
    return failure(400, "CLAIM_RESOLUTION_INVALID");
  if (request.method !== (read && !preview ? "GET" : "POST"))
    return failure(405, "METHOD_NOT_ALLOWED");
  const action = preview ? "preview" : write ? (write[2] ? "recovery" : "execute") : null;
  const report = (reason: ClaimResolutionLog["failure"]) => {
    if (action) observe?.({
      action,
      failure: reason,
      ...(request.signal.aborted ? { disconnected: true } : {}),
    });
  };
  if (!authority) {
    report("closed");
    return failure(503, "CLAIM_RESOLUTION_CLOSED");
  }
  if (request.signal.aborted) {
    report("disconnected");
    return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
  }
  const scope = { actorAccountId: user.id, tripId: trip.data };
  let stage: ClaimResolutionFailureStage | undefined;
  const adapter = createClaimResolutionAdapter(authority, ensureClaimantProfile && (async () => {
    const profileBoundary = createRequestBoundary(15000, request.signal);
    try {
      await profileBoundary.run(() => ensureClaimantProfile(profileBoundary.signal));
    } finally {
      profileBoundary.close();
    }
  }), (failureStage) => { stage = failureStage; });
  try {
    if (read && !preview && requestId?.success) {
      if (read[3] === "/create-person-context" || read[3] === "/provisional") {
        const method = read[3] === "/create-person-context" ? authority.readCreatePersonContext : authority.readProvisionalView;
        if (!method) return failure(503, "CLAIM_RESOLUTION_CLOSED");
        try {
          const raw = await method(scope, requestId.data);
          const value = read[3] === "/create-person-context"
            ? claimCreatePersonContextSchema.nullable().parse(raw) : claimProvisionalViewSchema.nullable().parse(raw);
          if (request.signal.aborted) return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
          if (value && (value.tripId !== scope.tripId || value.requestId !== requestId.data ||
              ("actorAccountId" in value ? value.actorAccountId : value.accountId) !== user.id))
            return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
          return value === null ? failure(404, "CLAIM_REQUEST_NOT_VISIBLE") : reply(200, value);
        } catch { return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE"); }
      }
      if (read[3]) {
        if (!authority.readRequestView) return failure(503, "CLAIM_RESOLUTION_CLOSED");
        const parsed = claimResolutionRequestViewSchema.nullable().safeParse(await authority.readRequestView(scope, requestId.data));
        if (!parsed.success) return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
        const value = parsed.data;
        if (request.signal.aborted) return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
        if (value && (value.accountId !== user.id || value.tripId !== trip.data || value.requestId !== requestId.data))
          return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
        return value === null ? failure(404, "CLAIM_REQUEST_NOT_VISIBLE") : reply(200, value);
      }
      const value = await adapter.read(scope, requestId.data);
      if (request.signal.aborted) return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
      return value === null
        ? failure(404, "CLAIM_REQUEST_NOT_VISIBLE")
        : reply(200, value);
    }
    const boundary = createRequestBoundary(15000, request.signal);
    let raw: unknown;
    try {
      raw = await readBoundedJson(new Response(request.body), 8192, boundary);
    } catch {
      return failure(400, "CLAIM_RESOLUTION_INVALID");
    } finally {
      boundary.close();
    }
    if (request.signal.aborted) {
      report("disconnected");
      return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
    }
    if (preview) {
      const selection = pendingClaimPreviewInputSchema.omit({ acceptDirectedAccount: true }).parse(raw);
      const value = await adapter.preview(scope, {
        ...selection,
        ...(request.headers.get(directedAccountAcceptHeader) === "1" ? { acceptDirectedAccount: true } : {}),
      });
      if (request.signal.aborted) {
        report("disconnected");
        return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
      }
      return value === null
        ? failure(404, "CLAIM_REQUEST_NOT_VISIBLE")
        : reply(200, value);
    }
    if (
      !raw ||
      typeof raw !== "object" ||
      !("operationId" in raw) ||
      request.headers.get("Idempotency-Key") !== raw.operationId
    )
      return failure(400, "CLAIM_RESOLUTION_INVALID");
    const result = write?.[2]
      ? await adapter.recover(scope, raw)
      : await adapter.execute(scope, raw);
    if (request.signal.aborted) {
      report(stage ?? "disconnected");
      return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
    }
    if (result.status === "UNAVAILABLE") report(stage ?? "unavailable");
    const status =
      result.status === "CLOSED" || result.status === "UNAVAILABLE"
        ? 503
        : result.status === "DENIED"
          ? 403
          : result.status === "CONFLICT"
            ? 409
            : result.status === "ABSENT_UNCONFIRMED"
              ? 202
              : 200;
    return reply(status, result);
  } catch (error) {
    if (error instanceof ZodError) return failure(400, "CLAIM_RESOLUTION_INVALID");
    if (preview) report(request.signal.aborted ? "disconnected" : "unavailable");
    if (error instanceof ClaimResolutionReadUnavailable) return failure(503, error.code);
    return failure(503, "CLAIM_RESOLUTION_UNAVAILABLE");
  }
}
