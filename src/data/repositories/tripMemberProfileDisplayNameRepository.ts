import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import { assertAccountRequestContext, type AccountRequestContext } from "@/data/auth/accountRequestContext";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { tripMemberProfileDisplayNamesResponse } from "@/domain/trip/tripMemberProfileDisplayNames";

export async function readTripMemberProfileDisplayNames(scope: AccountRequestContext) {
  coreUuid.parse(scope.tripId);
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  const result = await createAuthenticatedApiClient({}, undefined, scope)
    .get(`/v2/trips/${scope.tripId}/people/display-names`, tripMemberProfileDisplayNamesResponse);
  await assertAccountRequestContext(scope, requireAdoptedUserId);
  if (result.tripId !== scope.tripId) throw Error("TRIP_PROFILE_DISPLAY_NAMES_SCOPE_MISMATCH");
  return new Map(result.people.map(person => [person.personId, person.displayName]));
}
