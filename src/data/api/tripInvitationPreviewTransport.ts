import { z } from "zod";
import { fetch as expoFetch } from "expo/fetch";
import { createRequestBoundary, readBoundedJson } from "./requestBoundary";
import { devTripInvitationOrigin, isDevTripInvitationEnvironment, shareTripInvitationUrl } from "@/domain/trip/tripInvitationLink";
import { tripInvitationPreviewPath, tripInvitationPreviewLimit, tripInvitationPreviewSchema, type TripInvitationPreview } from "@/domain/trip/tripInvitationPreview";

const unavailable = z.strictObject({ status: z.literal("UNAVAILABLE") });

type Invitation = Parameters<typeof shareTripInvitationUrl>[0];
export type InvitationPreviewResult = TripInvitationPreview | { status: "UNAVAILABLE" | "TEMPORARY" };

export async function readInvitationPreview(invitation: Invitation, signal: AbortSignal): Promise<InvitationPreviewResult> {
  const base = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
  const transport = process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT;
  if (!isDevTripInvitationEnvironment(base, transport)) return { status: "TEMPORARY" };
  const { tripId, inviteId, token } = invitation;
  const link = shareTripInvitationUrl({ tripId, inviteId, token }, base, transport);
  const body = JSON.stringify({ link });
  if (new TextEncoder().encode(body).byteLength > tripInvitationPreviewLimit) return { status: "TEMPORARY" };
  const boundary = createRequestBoundary(4000, signal);
  try {
    const response = await boundary.run(() => expoFetch(`${devTripInvitationOrigin}${tripInvitationPreviewPath}`, {
      method: "POST", body, signal: boundary.signal, redirect: "error", credentials: "omit",
      headers: { "Content-Type": "application/json", Origin: devTripInvitationOrigin },
    }));
    if (response.status === 404) return unavailable.parse(await readBoundedJson(response, tripInvitationPreviewLimit, boundary));
    if (!response.ok) return { status: "TEMPORARY" };
    return tripInvitationPreviewSchema.parse(await readBoundedJson(response, tripInvitationPreviewLimit, boundary));
  } catch {
    return { status: "TEMPORARY" };
  } finally { boundary.close(); }
}
