import type { z } from "zod";
import type { coreParticipationSchema } from "../trip/tripCoreV2";
import type { GuestP1DraftSnapshot } from "./guestP1Draft";
import type { GuestAdoptionReceiptV2 } from "./guestAdoptionReceiptV2";
import { validateCoreCommand, type CoreCommand } from "../trip/tripCoreV2Commands";
import { canonicalCoreJson, type Json } from "../trip/tripCoreV2Json";

function mappedPerson(people: ReadonlyMap<string, string>, id: string) {
  const target = people.get(id);
  if (!target) throw Error("GUEST_ADOPTION_IDENTITY_PERSON_MISMATCH");
  return target;
}

type Participation = z.infer<typeof coreParticipationSchema>;
function mapParticipation<T extends Pick<Participation, "people" | "selfPersonId">>(
  participation: T,
  people: ReadonlyMap<string, string>,
): T {
  return {
    ...participation,
    people: participation.people.map(id => mappedPerson(people, id)),
    selfPersonId: participation.selfPersonId === null
      ? null
      : mappedPerson(people, participation.selfPersonId),
  };
}

// The receipt must already be qualified and pinned to the selected adoption.
// Only editor values are mapped. The repository still owns authorization and CAS.
export function mapGuestAdoptionP1EditorIdentity(
  snapshot: GuestP1DraftSnapshot,
  receipt: Extract<GuestAdoptionReceiptV2, { outcome: "PUBLISHED" }>,
): GuestP1DraftSnapshot {
  const trip = receipt.trips.find(trip => trip.tripId === snapshot.tripId);
  if (!trip || snapshot.mode !== "EDIT") throw Error("GUEST_ADOPTION_IDENTITY_PERSON_MISMATCH");
  const people = new Map(trip.personMappings.map(({ sourcePersonId, targetPersonId }) => [
    sourcePersonId, targetPersonId,
  ]));
  const mapFields = (fields: GuestP1DraftSnapshot["fields"]) => {
    const participation = mapParticipation(fields.participation, people);
    // The normal editor reads this set ordered by target Person ID.
    participation.people.sort();
    return { ...fields, participation };
  };
  return {
    ...snapshot,
    initialFields: mapFields(snapshot.initialFields),
    fields: mapFields(snapshot.fields),
  };
}

// Explicit Person leaves only. Mapping is not Account connection or permission authority.
export function mapGuestAdoptionCommandIdentity(
  original: CoreCommand,
  people: ReadonlyMap<string, string>,
): CoreCommand {
  const command = JSON.parse(canonicalCoreJson(original as Json));
  const payload = command.payload as {
    participation?: { people: string[]; selfPersonId: string | null };
    acl?: { people: string[] };
  };
  if (payload.participation) payload.participation = mapParticipation(payload.participation, people);
  if (payload.acl) payload.acl.people = payload.acl.people.map(id => mappedPerson(people, id));
  return validateCoreCommand(command);
}
