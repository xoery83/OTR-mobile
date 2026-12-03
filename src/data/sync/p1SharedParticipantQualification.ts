import { isNormalManualCreate, isReviewedSourceCreate } from "@/domain/trip/tripCoreV2Commands";
import type { TripPerson } from "@/domain/trip/person";
import type { CoreCommand } from "@/domain/trip/tripCoreV2Commands";
import { coreParticipationSchema } from "@/domain/trip/tripCoreV2";
import type { CoreAcceptedSnapshot } from "../repositories/tripCoreV2Repository";
import type { createTripPersonRepository } from "../repositories/tripPersonRepository";

// Ordinary Everyone participation follows the accepted roster. A terminal
// local Person create cannot contribute to that roster, and this command has no
// explicit reference to it. Live Person work still settles in its existing order.
function usesDynamicRosterWithoutNamedAcl(command: CoreCommand, payload: Record<string, unknown>) {
  const acl = payload.acl as { people?: readonly unknown[] } | undefined;
  return !acl?.people?.length && (
    isNormalManualCreate(command) ||
    (command.admission.mode === "MANUAL" && command.command === "SET_ITEM_PARTICIPATION")
  );
}

// A negative dependency check only; this never grants Core/Person permission.
export function p1SharedParticipantsReady(
  command: CoreCommand,
  persons: readonly TripPerson[],
) {
  const payload = command.payload as Record<string, unknown>;
  if (!Object.hasOwn(payload, "participation")) return true;
  const selected = coreParticipationSchema.parse(payload.participation);
  // Source Prepare's PRIVATE/SELF command deliberately leaves the creator implicit.
  // The owning Core resolves/verifies that identity; there are no selected Person dependencies.
  const acl = payload.acl as { visibility?: string; people?: unknown[] } | undefined;
  if (
    isReviewedSourceCreate(command) &&
    selected.mode === "SELF" &&
    selected.selfPersonId === null &&
    selected.people.length === 0 &&
    acl?.visibility === "PRIVATE" &&
    acl.people?.length === 0
  )
    return true;
  if (!persons.length || persons.some((person) => person.tripId !== command.tripId))
    return false;
  if (selected.mode === "WHOLE_GROUP") {
    const ignoreTerminal = usesDynamicRosterWithoutNamedAcl(command, payload);
    return persons.some((person) => !person.localState) && persons.every((person) =>
      !person.localState || (ignoreTerminal && person.localState === "LOCAL_SYNC_BLOCKED"),
    );
  }
  const ids = selected.mode === "SELF" ? [selected.selfPersonId] : selected.people;
  return ids.every(
    (id) =>
      !!id &&
      persons.some(
        (person) => person.personId === id && !person.localState,
      ),
  );
}

export async function manualP1ParticipantsReady(
  command: CoreCommand,
  accountId: string,
  people: Pick<ReturnType<typeof createTripPersonRepository>,
    "listTripPersons" | "listLocalPendingPersonIds">,
  readAccepted: () => Promise<CoreAcceptedSnapshot | null>,
) {
  const payload = command.payload as Record<string, unknown>;
  if (!Object.hasOwn(payload, "participation")) return true;
  const create = command.command === "CREATE_ITEM" && payload.family === "P1";
  if (command.admission.mode === "MANUAL" &&
      (create || command.command === "SET_ITEM_PARTICIPATION")) {
    const accepted = await readAccepted();
    if (accepted && (create || accepted.graph.itinerary_events.some(
      (row) => row.id === command.target.id && row.experience_family === "P1",
    ))) {
      const { actor, participatingPersonIds } = accepted;
      if (!actor.active || !actor.personId || actor.accountId !== accountId ||
          actor.tripId !== command.tripId || !participatingPersonIds.length)
        return false;
      const participation = coreParticipationSchema.parse(payload.participation);
      const roster = new Set(participatingPersonIds);
      if (participation.mode === "WHOLE_GROUP") {
        // An explicitly pending local Person still has to reach the accepted roster.
        const options = usesDynamicRosterWithoutNamedAcl(command, payload)
          ? { ignoreTerminal: true as const }
          : undefined;
        return (await people.listLocalPendingPersonIds(command.tripId, options)).every((id) => roster.has(id));
      }
      if (participation.mode === "SELF")
        return participation.selfPersonId === actor.personId && roster.has(actor.personId);
      return participation.people.every((id) => roster.has(id));
    }
  }
  return p1SharedParticipantsReady(command, await people.listTripPersons(command.tripId));
}
