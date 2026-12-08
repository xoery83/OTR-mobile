import { z } from "zod";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import { createRequestBoundary, readBoundedJson } from "../../src/data/api/requestBoundary";
import { readDevTripInvitationUrl } from "../../src/domain/trip/tripInvitationLink";
import { tripInvitationPreviewPath, tripInvitationPreviewSchema } from "../../src/domain/trip/tripInvitationPreview";
import type { CorePgConnection } from "./tripCoreV2PgStorage";

export { tripInvitationPreviewPath };
export const tripInvitationPreviewLimit = 4608;

type Invitation = Readonly<{ tripId: string; inviteId: string; token: string }>;
export type TripInvitationPreviewReader = (invite: Invitation, signal: AbortSignal) => Promise<unknown>;

export function composeTripInvitationPreview(connection: CorePgConnection, assertOpen: () => void): TripInvitationPreviewReader {
  return (invite, signal) => {
    assertOpen();
    return connection.withLease(async lease => {
      await lease.query("BEGIN READ ONLY");
      try {
        const result = await lease.query(
          "SELECT public.trip_invitation_public_preview($1::uuid,$2::uuid,$3::text) AS summary",
          [invite.tripId, invite.inviteId, invite.token],
        );
        assertOpen();
        if (result.rows.length !== 1 || !("summary" in result.rows[0])) throw Error("INVITATION_PREVIEW_UNAVAILABLE");
        await lease.query("COMMIT");
        return result.rows[0].summary;
      } catch (error) {
        await lease.query("ROLLBACK").catch(() => lease.retire());
        throw error;
      }
    }, { signal });
  };
}

const response = (status: number, body: object) => Response.json(body, {
  status,
  headers: {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  },
});
const webInput = z.strictObject({ link: z.string().max(4200) });
const nativeInput = z.strictObject({ tripId: coreUuid, inviteId: coreUuid, token: z.string().min(1) });

export function createTripInvitationPreviewHandler(reader?: TripInvitationPreviewReader) {
  let active = 0;
  return async (request: Request, url: URL, allowWebLink = true) => {
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "private, no-store" } });
    const origin = request.headers.get("Origin");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.search || (origin !== `https://${url.host}` &&
      !(loopback && origin === `http://${url.host}`)))
      return response(404, { status: "UNAVAILABLE" });
    if (!reader || active >= 2) return response(503, { status: "TEMPORARY" });
    const boundary = createRequestBoundary(2500, request.signal);
    let acquired = false;
    try {
      const body = await readBoundedJson(new Response(request.body), tripInvitationPreviewLimit, boundary);
      const native = nativeInput.safeParse(body);
      const web = allowWebLink && !native.success ? webInput.safeParse(body) : null;
      const source = native.success ? native.data : web?.success ? readDevTripInvitationUrl(web.data.link) : null;
      if (!source || !coreUuid.safeParse(source.tripId).success || !coreUuid.safeParse(source.inviteId).success ||
          !source.token || Buffer.byteLength(source.token) > 4096) return response(404, { status: "UNAVAILABLE" });
      if (active >= 2 || request.signal.aborted) return response(503, { status: "TEMPORARY" });
      active += 1;
      acquired = true;
      const raw = await reader({ tripId: source.tripId, inviteId: source.inviteId, token: source.token }, boundary.signal);
      const result = tripInvitationPreviewSchema.nullable().safeParse(raw);
      if (!result.success || boundary.signal.aborted) return response(503, { status: "TEMPORARY" });
      if (!result.data) return response(404, { status: "UNAVAILABLE" });
      return response(200, result.data);
    } catch {
      return response(acquired ? 503 : 404, { status: acquired ? "TEMPORARY" : "UNAVAILABLE" });
    } finally {
      boundary.close();
      if (acquired) active -= 1;
    }
  };
}
