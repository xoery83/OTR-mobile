import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { readTripInvitationReviewIndex } from "@/data/repositories/tripInvitationReviewIndex";
import { replaceTripInvitationReviews, tripInvitationReviewVersion } from "@/features/people/tripInvitationReviewProjection";

export async function refreshTripInvitationReviews(tripId: string, current: () => boolean) {
  const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
  if (!current()) return;
  const version = tripInvitationReviewVersion(context);
  const { attempts, resolutionReader } = await readNativeDirectedInvitePorts();
  if (!current()) return;
  const attempt = await attempts.readResolution(context);
  if (!current()) return;
  const unresolved = attempt && !attempt.receipt &&
    !(attempt.rejection && attempt.rejectionSource === "INITIAL_EXECUTION")
    ? attempt.original.requestId : undefined;
  const snapshot = await readTripInvitationReviewIndex(resolutionReader, context, current, unresolved);
  if (snapshot && current())
    await replaceTripInvitationReviews(context, version, snapshot.reviews, current);
}
