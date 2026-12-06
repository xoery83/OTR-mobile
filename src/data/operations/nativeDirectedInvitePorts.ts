import type { SecureSessionStorage } from "../auth/authSessionRepository";
import { requireAdoptedUserId } from "../auth/authRepository";
import { createDirectedInviteReadRepository } from "../repositories/directedInviteReadRepository";
import { createMemberClaimAttemptRepository } from "../repositories/memberClaimAttemptRepository";
import { createIncomingInvitationSelection } from "@/data/repositories/incomingInvitationSelection";
import { invalidateTripFromCloud, refreshDirectedClaimPeople } from "../sync/tripDownstreamCoordinator";
import { createMemberRemovalTransport } from "../api/memberRemovalTransport";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { readInitializedDatabase } from "../db/database";
import { createTripInvitationSharingCache } from "../repositories/tripInvitationSharingCache";
import { refreshTripInvitation, subscribeTripInvitation } from "../sync/tripInvitationReadback";
import { createGeneralInviteRepository } from "../repositories/generalInviteRepository";
import { readInvitationPreview } from "../api/tripInvitationPreviewTransport";
import { createGeneralClaimIntake } from "../repositories/generalClaimIntake";
import { createClaimResolutionRepository } from "../repositories/claimResolutionRepository";
import { personCloudCreateCommandSchema } from "@/domain/trip/tripPersonCloudCreate";
import { createUuid } from "@/domain/localId";
import type { AccountRequestContext } from "../auth/accountRequestContext";

// Uses the normal Auth token path and Auth's existing durable original-attempt store.
export function createNativeDirectedInvitePorts(storage: SecureSessionStorage) {
  const resolutionReader = createClaimResolutionRepository(requireAdoptedUserId);
  const general = createGeneralInviteRepository(requireAdoptedUserId);
  const attempts = createMemberClaimAttemptRepository(
    storage, requireAdoptedUserId, undefined, resolutionReader, general,
    createMemberRemovalTransport(requireAdoptedUserId, tripCoreSha256Hex),
  );
  return {
    account: requireAdoptedUserId,
    reader: createDirectedInviteReadRepository(requireAdoptedUserId),
    attempts,
    generalInviteDelivery: general.delivery,
    async stableTripInvitation(context: AccountRequestContext) {
      const cache = createTripInvitationSharingCache(await readInitializedDatabase(), requireAdoptedUserId);
      return {
        read: () => cache.read(context),
        markAcceptedForRefresh: (inviteId: string, issueOperationId: string, predecessor: string | null, closed: boolean) =>
          cache.markAcceptedForRefresh(context, inviteId, issueOperationId, predecessor, closed),
        refresh: (afterExistingRead?: boolean) => refreshTripInvitation(cache, general.current, context, afterExistingRead),
        subscribe: (callback: () => void) => subscribeTripInvitation(context, callback),
      };
    },
    memberAccess: {
      async hasPending(context: AccountRequestContext) {
        return Boolean(await attempts.readMemberAccess(context));
      },
      readActions: attempts.readMemberAccessActions,
      async recover(context: AccountRequestContext) {
        const receipt = await attempts.recoverMemberAccess(context);
        return receipt && { operationId: receipt.operationId, outcome: receipt.outcome };
      },
      archive: attempts.clearResolvedMemberAccess,
      async invalidateTrip(context: AccountRequestContext) {
        return invalidateTripFromCloud(context);
      },
    },
    resolutionReader,
    generalClaimIntake: createGeneralClaimIntake(storage, requireAdoptedUserId, resolutionReader.verifyOrigin, readInvitationPreview),
    async prepareNewResolutionPerson(
      context: AccountRequestContext,
      displayName: string,
      requestId: string,
      expectedRevision: number,
    ) {
      // Current resolver/request proof; never substitute the Original Owner's identity.
      const parent = await resolutionReader.createPersonContext(context, requestId);
      if (!parent || parent.requestRevision !== expectedRevision)
        throw Error("CLAIM_PERSON_CONTEXT_CHANGED");
      return personCloudCreateCommandSchema.parse({
        ...(parent.tripCreateOperationId ? { version: 1, tripCreateOperationId: parent.tripCreateOperationId }
          : { version: 2, expectedEpoch: parent.expectedEpoch, expectedAccessRevision: parent.expectedAccessRevision }),
        operationId: createUuid(),
        personId: createUuid(),
        tripId: context.tripId,
        dataOwnership: "CLOUD_SHARED_AUTHORED",
        displayName,
      });
    },
    selection: createIncomingInvitationSelection(storage, requireAdoptedUserId),
    refreshAndReadPeople: refreshDirectedClaimPeople,
  };
}
