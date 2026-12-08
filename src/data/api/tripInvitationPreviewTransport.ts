import { fetch as expoFetch } from "expo/fetch";
import { createRequestBoundary, readBoundedJson } from "./requestBoundary";
import { devTripInvitationOrigin, isDevTripInvitationEnvironment, shareTripInvitationUrl } from "@/domain/trip/tripInvitationLink";
import { tripInvitationPreviewSchema, type TripInvitationPreview } from "@/domain/trip/tripInvitationPreview";

export type InvitationPreviewResult = TripInvitationPreview | { status: "NOT_CONFIGURED" | "UNAVAILABLE" | "TEMPORARY" };

export async function readTripInvitationPreview(
  invitation: { tripId: string; inviteId: string; token: string },
  signal: AbortSignal,
): Promise<InvitationPreviewResult> {
  const baseUrl = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
  const transport = process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT;
  if (!isDevTripInvitationEnvironment(baseUrl, transport)) return { status: "NOT_CONFIGURED" };
  const boundary = createRequestBoundary(4000, signal);
  try {
    const response = await boundary.run(() => expoFetch(`${devTripInvitationOrigin}/trip-invitations/preview`, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: { Origin: devTripInvitationOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ link: shareTripInvitationUrl({
        tripId: invitation.tripId, inviteId: invitation.inviteId, token: invitation.token,
      }, baseUrl, transport) }),
      signal: boundary.signal,
    }));
    if (response.status === 404) return { status: "UNAVAILABLE" };
    if (!response.ok) return { status: "TEMPORARY" };
    const parsed = tripInvitationPreviewSchema.safeParse(await readBoundedJson(response, 4096, boundary));
    return parsed.success ? parsed.data : { status: "TEMPORARY" };
  } catch {
    return { status: "TEMPORARY" };
  } finally {
    boundary.close();
  }
}
