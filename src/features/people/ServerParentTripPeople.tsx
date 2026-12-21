import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import {
  readServerParentPeopleContext,
  saveExistingTripTravelerLocally,
  saveServerParentTripTraveler,
  saveLocalCreatorTripTraveler,
} from "@/data/repositories/tripPersonCloudCreateRepository";
import type { AddTravelerInput } from "./AddTravelerSheet";

const sameContext = (a: AccountRequestContext, b: AccountRequestContext) =>
  a.accountId === b.accountId && a.tripId === b.tripId && a.generation === b.generation;

// Button availability follows the scoped People setup. Save obtains current authority.
export function useServerParentTripPeople({
  tripId,
  generation,
  setup,
  onSetup,
  onTravelerSaved,
}: {
  tripId: string;
  generation: number;
  setup: TripPreparationSetup | null;
  onSetup(setup: TripPreparationSetup): void;
  onTravelerSaved?(): void;
}) {
  const current =
    setup?.context.tripId === tripId && setup.context.generation === generation
      ? setup
      : null;
  const localCreator = current?.members.state === "AVAILABLE" &&
    current.members.canAddTravelersOffline === true;
  const actors =
    current?.members.state === "AVAILABLE" && (localCreator || current.members.canManageTravelers)
      ? current.members.people.filter((person) => person.isCurrentActor)
      : [];
  const actorId = actors.length === 1 ? actors[0].personId : null;
  const scope = current?.context;
  const accountId = scope?.accountId,
    scopeTripId = scope?.tripId,
    scopeGeneration = scope?.generation;
  const qualificationKey = useMemo(
    () => ({ accountId, tripId: scopeTripId, generation: scopeGeneration, actorId, localCreator }),
    [accountId, scopeTripId, scopeGeneration, actorId, localCreator],
  );
  const alive = useRef(false);
  const latest = useRef({ current, actorId, onSetup, onTravelerSaved, qualificationKey });
  useLayoutEffect(() => {
    latest.current = { current, actorId, onSetup, onTravelerSaved, qualificationKey };
  }, [current, actorId, onSetup, onTravelerSaved, qualificationKey]);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const isCurrent = useCallback(
    (origin: AccountRequestContext, owner: string, key?: typeof qualificationKey) =>
      alive.current &&
      origin.generation === getAccountGeneration() &&
      !!latest.current.current &&
      sameContext(origin, latest.current.current.context) &&
      (!key || (latest.current.actorId === owner && latest.current.qualificationKey === key)),
    [],
  );
  const add = scope && actorId && generation === getAccountGeneration()
    ? async (input: AddTravelerInput) => {
        if (!isCurrent(scope, actorId, qualificationKey))
          throw Error("PEOPLE_CONTEXT_CHANGED");
        const origin = scope;
        const owner = actorId;
        const members = latest.current.current?.members;
        const authored = await saveExistingTripTravelerLocally(origin, input,
          members?.state === "AVAILABLE" ? members.existingTravelerAuthority : undefined);
        if (!authored && !isCurrent(origin, owner, qualificationKey))
          throw Error("PEOPLE_CONTEXT_CHANGED");
        const result = authored ?? (localCreator
          ? await saveLocalCreatorTripTraveler(origin, input)
          : await saveServerParentTripTraveler(origin, input, async () => {
            if (!isCurrent(origin, owner, qualificationKey))
              throw Error("PEOPLE_CONTEXT_CHANGED");
            const proof = await readServerParentPeopleContext(origin, true);
            if (!isCurrent(origin, owner, qualificationKey) ||
                !sameContext(proof.context, origin) || proof.ownerPersonId !== owner)
              throw Error("PEOPLE_CONTEXT_CHANGED");
            return proof;
          }, true));
        if (!isCurrent(origin, owner))
          throw Error("PEOPLE_CONTEXT_CHANGED");
        if (latest.current.actorId !== owner) return;
        latest.current.onTravelerSaved?.();
        const currentSetup = latest.current.current!;
        const roles = new Map(currentSetup.members.state === "AVAILABLE"
          ? currentSetup.members.people.map(person => [person.personId, person.role]) : []);
        latest.current.onSetup({
          ...currentSetup,
          members: {
            ...currentSetup.members,
            state: "AVAILABLE",
            // The save returns the Ledger roster, including retained historical
            // identities. Only this create can add a row to the scoped People view.
            people: result.people
              .filter((person) =>
                (roles.has(person.personId) || person.personId === input.personId) &&
                (person.displayName.trim() || person.personId === owner),
              )
              .map(({ personId, displayName, localState, connection }) => ({
                personId,
                displayName,
                ...(localState ? { localState } : {}),
                ...(connection ? { connection } : {}),
                ...(roles.get(personId) ? { role: roles.get(personId) } : {}),
                isCurrentActor: personId === owner,
              })),
          },
        });
      }
    : undefined;
  return { setup: current, onAddTraveler: add };
}
