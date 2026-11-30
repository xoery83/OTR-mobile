import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import { readTripPreparationSetupRepository, type TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import {
  readServerParentPeopleContext,
  saveServerParentTripTraveler,
} from "@/data/repositories/tripPersonCloudCreateRepository";
import { TripMembersSummary } from "@/features/day-feed/TripSetupRows";
import type { AddTravelerInput } from "./AddTravelerSheet";

const sameContext = (a: AccountRequestContext, b: AccountRequestContext) =>
  a.accountId === b.accountId && a.tripId === b.tripId && a.generation === b.generation;

// Mounting permits a read-only qualification attempt. Only a verified proof enables Add.
export function ServerParentTripPeople({
  tripId,
  generation,
  refreshKey = 0,
  setup,
  showInvitation,
  onSetup,
}: {
  tripId: string;
  generation: number;
  refreshKey?: number;
  setup: TripPreparationSetup | null;
  showInvitation: boolean;
  onSetup(setup: TripPreparationSetup): void;
}) {
  const current =
    setup?.context.tripId === tripId && setup.context.generation === generation
      ? setup
      : null;
  const actors =
    current?.members.state === "AVAILABLE"
      ? current.members.people.filter((person) => person.isCurrentActor)
      : [];
  const actorId = actors.length === 1 ? actors[0].personId : null;
  const scope = current?.context;
  const accountId = scope?.accountId,
    scopeTripId = scope?.tripId,
    scopeGeneration = scope?.generation;
  const qualificationKey = useMemo(
    () => ({ accountId, tripId: scopeTripId, generation: scopeGeneration, actorId, refreshKey }),
    [accountId, scopeTripId, scopeGeneration, actorId, refreshKey],
  );
  const [qualified, setQualified] = useState<
    | (Awaited<ReturnType<typeof readServerParentPeopleContext>> & {
        key: typeof qualificationKey;
      })
    | undefined
  >();
  const alive = useRef(false);
  const latest = useRef({ current, actorId, onSetup, qualificationKey });
  useLayoutEffect(() => {
    latest.current = { current, actorId, onSetup, qualificationKey };
  }, [current, actorId, onSetup, qualificationKey]);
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
      (latest.current.actorId === null || latest.current.actorId === owner) &&
      (!key || latest.current.qualificationKey === key),
    [],
  );
  useEffect(() => {
    let cancelled = false;
    const { accountId, tripId, generation } = qualificationKey;
    if (accountId && tripId && generation !== undefined) {
      const origin = Object.freeze({ accountId, tripId, generation });
      void readServerParentPeopleContext(origin)
        .then(async (proof) => {
          if (cancelled || !isCurrent(origin, proof.ownerPersonId, qualificationKey) ||
              !sameContext(proof.context, origin)) return;
          if (latest.current.actorId === null) {
            const restored = await (await readTripPreparationSetupRepository()).read(tripId);
            const actors = restored.members.state === "AVAILABLE"
              ? restored.members.people.filter((person) => person.isCurrentActor) : [];
            if (cancelled || !isCurrent(origin, proof.ownerPersonId, qualificationKey) ||
                !sameContext(restored.context, origin) || actors.length !== 1 ||
                actors[0].personId !== proof.ownerPersonId) return;
            if (restored !== latest.current.current) latest.current.onSetup(restored);
          }
          setQualified({ ...proof, key: qualificationKey });
        })
        .catch(() => {
          // A missing/closed parent never enables authoring or removes the readable roster.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [isCurrent, qualificationKey]);
  const available =
    qualified &&
    qualified.key === qualificationKey &&
    scope &&
    actorId === qualified.ownerPersonId &&
    sameContext(qualified.context, scope) &&
    generation === getAccountGeneration();
  const add = available
    ? async (input: AddTravelerInput) => {
        const origin = qualified.context;
        const owner = qualified.ownerPersonId;
        if (!isCurrent(origin, owner, qualified.key))
          throw Error("PEOPLE_CONTEXT_CHANGED");
        // Revalidate the opening proof against the current local snapshot before queueing.
        const result = await saveServerParentTripTraveler(qualified, input);
        if (!isCurrent(origin, owner))
          throw Error("PEOPLE_CONTEXT_CHANGED");
        if (latest.current.actorId !== owner) return;
        const currentSetup = latest.current.current!;
        latest.current.onSetup({
          ...currentSetup,
          members: {
            state: "AVAILABLE",
            people: result.people
              .filter((person) => person.displayName.trim() || person.personId === owner)
              .map(({ personId, displayName, localState, connection }) => ({
                personId,
                displayName,
                ...(localState ? { localState } : {}),
                ...(connection ? { connection } : {}),
                isCurrentActor: personId === owner,
              })),
          },
        });
      }
    : undefined;
  return (
    <TripMembersSummary
      tripId={tripId}
      generation={generation}
      setup={current}
      showInvitation={showInvitation}
      onAddTraveler={add}
    />
  );
}
