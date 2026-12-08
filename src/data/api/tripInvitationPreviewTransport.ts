import { fetch as expoFetch } from "expo/fetch";
import { createRequestBoundary, readBoundedJson } from "./requestBoundary";
import { devTripInvitationOrigin, shareTripInvitationUrl } from "@/domain/trip/tripInvitationLink";
import { tripInvitationPreviewPath, tripInvitationPreviewSchema, type TripInvitationPreview } from "@/domain/trip/tripInvitationPreview";

export type InvitationPreviewResult = TripInvitationPreview | { status: "UNAVAILABLE" | "TEMPORARY" };

export async function readTripInvitationPreview(
  invitation: { tripId: string; inviteId: string; token: string },
  signal: AbortSignal,
): Promise<InvitationPreviewResult> {
  const boundary = createRequestBoundary(4000, signal);
  try {
    const base = new URL(process.env.EXPO_PUBLIC_OTR_API_BASE_URL ?? "");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
    if ((base.protocol !== "https:" && !(base.protocol === "http:" && loopback)) || base.username || base.password)
      return { status: "TEMPORARY" };
    const source = { tripId: invitation.tripId, inviteId: invitation.inviteId, token: invitation.token };
    // The current Shared DEV backend also accepts the existing web envelope.
    const body = base.origin === devTripInvitationOrigin
      ? { link: shareTripInvitationUrl(source, devTripInvitationOrigin, "dev") }
      : source;
    const response = await boundary.run(() => expoFetch(new URL(tripInvitationPreviewPath, base).toString(), {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: { Origin: base.origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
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
