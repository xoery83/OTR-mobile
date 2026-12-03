import { z } from "zod";
import { tripInvitationSnapshot, tripInvitationStateVersionHeader } from "../../src/domain/auth/tripInvitationSnapshot";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import { createRequestBoundary, readBoundedJson } from "../../src/data/api/requestBoundary";
import { generalInviteIssueSchema, generalInviteResultSchema, generalInviteRecoverySchema, generalInviteDeliverySchema,
  generalInviteReceiptForOriginal, generalInviteCommandSchema, generalInviteLifecycleSchema, generalInviteLifecycleResultSchema,
  generalInviteLifecycleReceiptForOriginal, type GeneralInviteAuthority } from "../../src/data/api/generalInviteContracts";
import { isNormalAccount, type AuthenticatedAccount } from "./authAccountQualification";
const response = (status: number, body: unknown) => Response.json(body, { status,
  headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
const failure = (status: number, code: string) => response(status, { error: { code } });

export type GeneralInviteLog = {
  action: "ISSUE" | "CLOSE" | "ROTATE" | "recovery" | "delivery" | "current";
  failure?: "unclassified" | "schema" | "55P03" | "57014" | "40P01";
};

// Delivery is an explicit sensitive read, distinct from original-operation recovery and acceptance.
export async function tripGeneralInviteBoundary(
  request: Request, user: AuthenticatedAccount, authority?: GeneralInviteAuthority,
  observe?: (event: GeneralInviteLog) => void,
) {
  if (!isNormalAccount(user)) return failure(403, "GENERAL_INVITE_NORMAL_ACCOUNT_REQUIRED");
  const url = new URL(request.url), path = /^\/v2\/trips\/([^/]+)\/general-invite-operations(?:\/(recovery|delivery))?$/.exec(url.pathname);
  const trip = coreUuid.safeParse(path?.[1]);
  if (!path || !trip.success || url.search) return failure(400, "GENERAL_INVITE_INVALID");
  if (request.method === "GET" && path[2] === "delivery") {
    if (!authority?.current) return failure(405, "METHOD_NOT_ALLOWED");
    try {
      const value = tripInvitationSnapshot.nullable().parse(
        await authority.current({ actorAccountId: user.id, tripId: trip.data }),
      );
      if (request.signal.aborted || (value && (value.accountId !== user.id || value.tripId !== trip.data)))
        return failure(503, "STABLE_INVITE_UNAVAILABLE");
      if (value && "managementOnly" in value && request.headers.get(tripInvitationStateVersionHeader) !== "2")
        return failure(403, "STABLE_INVITE_FORBIDDEN");
      return response(200, value);
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      return code === "42501" ? failure(403, "STABLE_INVITE_FORBIDDEN") : failure(503, "STABLE_INVITE_UNAVAILABLE");
    } finally {
      observe?.({ action: "current" });
    }
  }
  if (request.method !== "POST") return failure(405, "METHOD_NOT_ALLOWED");
  if (!authority) return path[2] === "delivery" ? failure(503, "GENERAL_INVITE_CLOSED") : response(503, { status: "CLOSED" });
  const scope = { actorAccountId: user.id, tripId: trip.data };
  const boundary = createRequestBoundary(15000, request.signal);
  let raw: unknown;
  try { raw = await readBoundedJson(new Response(request.body), 8192, boundary); }
  catch { return failure(400, "GENERAL_INVITE_INVALID"); }
  finally { boundary.close(); }
  const parsed = (path[2] ? z.strictObject({ operationId: coreUuid }) :
    generalInviteCommandSchema).safeParse(raw);
  if (!parsed.success || request.headers.get("Idempotency-Key") !== parsed.data.operationId) return failure(400, "GENERAL_INVITE_INVALID");
  const kind = "kind" in parsed.data ? parsed.data.kind : undefined;
  const action = path[2] === "recovery" || path[2] === "delivery"
    ? path[2] : kind === "CLOSE" || kind === "ROTATE" ? kind : "ISSUE";
  let fault: GeneralInviteLog["failure"];
  try {
    if (request.signal.aborted) return failure(503, "GENERAL_INVITE_UNAVAILABLE");
    if (path[2] === "delivery") {
      const value = generalInviteDeliverySchema.nullable().parse(await authority.delivery(scope, parsed.data.operationId));
      if (request.signal.aborted) return failure(503, "GENERAL_INVITE_UNAVAILABLE");
      if (!value) return failure(403, "GENERAL_INVITE_NOT_DELIVERABLE");
      if (value.accountId !== user.id || value.tripId !== trip.data || value.operationId !== parsed.data.operationId)
        return failure(503, "GENERAL_INVITE_UNAVAILABLE");
      return response(200, value);
    }
    if (path[2] === "recovery") {
      const value = generalInviteRecoverySchema.parse(await authority.recover(scope, parsed.data.operationId));
      if (request.signal.aborted) return response(503, { status: "UNAVAILABLE" });
      if (value.status === "FOUND" && (value.receipt.actorAccountId !== user.id || value.receipt.tripId !== trip.data || value.receipt.operationId !== parsed.data.operationId))
        return response(503, { status: "UNAVAILABLE" });
      return response(value.status === "FOUND" ? 200 : value.status === "CONFLICT" ? 409 : value.status === "ABSENT_UNCONFIRMED" ? 202 : 503, value);
    }
    if ("kind" in parsed.data) {
      if (!authority.lifecycle) return response(503, { status: "CLOSED" });
      const input = generalInviteLifecycleSchema.parse(parsed.data);
      const value = generalInviteLifecycleResultSchema.parse(await authority.lifecycle(scope, input));
      if (request.signal.aborted) return response(503, { status: "UNAVAILABLE" });
      if (value.status === "RECORDED") generalInviteLifecycleReceiptForOriginal(scope, input, value.receipt);
      return response(value.status === "RECORDED" ? 200 : value.status === "DENIED" ? 403 : value.status === "CONFLICT" ? 409 : 503, value);
    }
    const input = generalInviteIssueSchema.parse(parsed.data), value = generalInviteResultSchema.parse(await authority.issue(scope, input));
    if (request.signal.aborted) return response(503, { status: "UNAVAILABLE" });
    if (value.status === "RECORDED") generalInviteReceiptForOriginal(scope, input, value.receipt);
    return response(value.status === "RECORDED" ? 200 : value.status === "DENIED" ? 403 : value.status === "CONFLICT" ? 409 : 503, value);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    fault = code === "55P03" || code === "57014" || code === "40P01" ? code
      : error instanceof z.ZodError ? "schema" : "unclassified";
    return path[2] === "delivery" ? failure(503, "GENERAL_INVITE_UNAVAILABLE") : response(503, { status: "UNAVAILABLE" });
  } finally {
    observe?.({ action, ...(fault ? { failure: fault } : {}) });
  }
}
