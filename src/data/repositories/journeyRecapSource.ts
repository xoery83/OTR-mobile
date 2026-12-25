import type { AccountRequestContext } from "../auth/accountRequestContext";
import type { createTripDayFeedReader } from "./tripDayFeedRepository";
import type { SnapshotTripFacts } from "@/domain/trip/journeySnapshot";

export type RecapTripRead = Awaited<
  ReturnType<ReturnType<typeof createTripDayFeedReader>["trip"]>
>;
export type JourneyRecapContext = {
  scope: AccountRequestContext;
  sourceStamp: string;
};

export function journeyRecapContext(
  read: RecapTripRead | null,
  root: SnapshotTripFacts | null,
): JourneyRecapContext | null {
  if (!read || !root || read.localManualStatus === "UNAVAILABLE") return null;
  const tripId = root.id;
  const projection = read.observed?.projection;
  const manual = read.localManual;
  if (
    projection &&
    (projection.version !== 2 ||
      read.observed?.sourceStatus !== "CURRENTLY_MATCHES_SOURCE" ||
      projection.tripId !== tripId ||
      projection.accountId !== read.scope.accountId ||
      projection.generation !== read.scope.generation)
  )
    return null;
  if (
    manual &&
    (manual.scope.tripId !== tripId ||
      manual.scope.accountId !== read.scope.accountId ||
      manual.scope.generation !== read.scope.generation ||
      !manual.source.fingerprint)
  )
    return null;
  if (!projection && !manual) return null;
  // The accepted collection's refresh generation changes on reinstall even
  // when its epoch, manifest and typed permissions are identical. The verified
  // content/authority stamps persist across that refresh and process launches.
  const core = projection?.version === 2 ? projection.source : null;
  if (
    core &&
    (!core.participatingRosterHash ||
      (core.authority !== "LOCAL_COMMITTED" &&
        (!core.epoch ||
          core.revision == null ||
          core.accessRevision == null ||
          !core.actorPersonBindingHash ||
          !core.manifestSha256)))
  )
    return null;
  return {
    scope: { ...read.scope, tripId },
    sourceStamp: JSON.stringify([
      root.startDate,
      root.endDate,
      core?.epoch,
      core?.revision,
      core?.accessRevision,
      core?.actorPersonBindingHash,
      core?.participatingRosterHash,
      core?.manifestSha256,
      core?.localRevision,
      core?.authority,
      manual?.source.fingerprint,
    ]),
  };
}
