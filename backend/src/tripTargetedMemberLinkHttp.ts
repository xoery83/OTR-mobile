import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import {
  createRequestBoundary,
  readBoundedJson,
} from "../../src/data/api/requestBoundary";
import {
  parseTargetedMemberLinkResult,
  targetedMemberLinkInput,
  type TargetedMemberLinkAuthority,
} from "../../src/data/api/targetedMemberLinkContracts";
import { isNormalAccount, type AuthenticatedAccount } from "./authAccountQualification";
import { TargetedMemberLinkDenied } from "./tripTargetedMemberLink";

const path = /^\/v2\/trips\/([^/]+)\/targeted-member-link$/;
export const isTargetedMemberLinkRoute = (pathname: string) => path.test(pathname);
const reply = (status: number, value: unknown) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
  });
const failure = (status: number, code: string) => reply(status, { error: { code } });

export async function targetedMemberLinkBoundary(
  request: Request,
  user: AuthenticatedAccount,
  authority?: TargetedMemberLinkAuthority,
  ensureProfile?: (signal: AbortSignal) => Promise<void>,
) {
  if (!isNormalAccount(user)) return failure(403, "MEMBER_LINK_NORMAL_ACCOUNT_REQUIRED");
  if (request.method !== "POST") return failure(405, "METHOD_NOT_ALLOWED");
  const url = new URL(request.url);
  const trip = coreUuid.safeParse(path.exec(url.pathname)?.[1]);
  if (!trip.success || url.search) return failure(400, "MEMBER_LINK_INVALID");
  if (!authority) return failure(503, "MEMBER_LINK_CLOSED");
  const deadline = createRequestBoundary(15000, request.signal);
  try {
    const raw = await readBoundedJson(new Response(request.body), 1024, deadline).catch(
      () => null,
    );
    const input = targetedMemberLinkInput.safeParse(raw);
    if (
      !input.success ||
      ("operationId" in input.data &&
        request.headers.get("Idempotency-Key") !== input.data.operationId)
    )
      return failure(400, "MEMBER_LINK_INVALID");
    const scope = { actorAccountId: user.id, tripId: trip.data };
    if (input.data.action === "ACCEPT" && ensureProfile)
      await deadline.run(() => ensureProfile(deadline.signal));
    const value = await deadline.run(() => authority(scope, input.data));
    if (value === null)
      return input.data.action === "CURRENT"
        ? reply(200, null)
        : failure(403, "MEMBER_LINK_UNAVAILABLE");
    return reply(200, parseTargetedMemberLinkResult(scope, input.data, value));
  } catch (error) {
    if (
      error instanceof TargetedMemberLinkDenied ||
      (error instanceof Error && "code" in error && error.code === "42501")
    )
      return failure(403, "MEMBER_LINK_UNAVAILABLE");
    return failure(503, "MEMBER_LINK_UNCONFIRMED");
  } finally {
    deadline.close();
  }
}
