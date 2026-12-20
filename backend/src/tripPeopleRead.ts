import { z } from "zod";
import { coreMemberAccessInputSchema, memberAccessCommandPersonHeader } from "../../src/domain/trip/tripCoreMemberAccess";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import { coreHashValue } from "../../src/domain/trip/tripCoreV2Read";
import type { ImportHash } from "../../src/domain/trip/flightImportReview";
import {
  personCloudCreateVersionHeader,
  rosterSnapshotSchema,
  tripActorRoleHeader,
  tripActorRoleRosterSchema,
  tripActorRoleSchema,
} from "../../src/domain/trip/tripPersonCloudCreate";
import type { CorePgLease } from "./tripCoreV2PgStorage";

import { tripMemberProfileDisplayNamesResponse } from "../../src/domain/trip/tripMemberProfileDisplayNames";

export { rosterSnapshotSchema };

const rowSchema = z.strictObject({
  personId: coreUuid,
  tripId: coreUuid,
  ledgerMemberId: coreUuid.nullable(),
  ledgerTripId: coreUuid.nullable(),
  authority: z.literal("JOURNEY_MEMBERS_A1"),
  displayName: z.string(),
  role: z.string().nullable(),
  participationActive: z.boolean(),
  participationRevision: z.number().int().nonnegative().safe(),
});
export async function readRosterRows(lease: CorePgLease, actor: string, trip: string) {
  return z
    .array(rowSchema)
    .max(20000)
    .parse(
      (
        await lease.query(
          "SELECT public.trip_core_read_roster($1::uuid,$2::uuid) AS result",
          [actor, trip],
        )
      ).rows[0]?.result,
    );
}
export async function projectTripRoster(
  input: unknown,
  actor: string,
  trip: string,
  hash: ImportHash,
) {
  coreUuid.parse(actor);
  coreUuid.parse(trip);
  const rows = z
    .array(rowSchema)
    .max(20000)
    .parse(input)
    .sort((a, b) => a.personId.localeCompare(b.personId));
  if (
    rows.some((p) => p.tripId !== trip) ||
    new Set(rows.map((p) => p.personId)).size !== rows.length
  )
    throw new Error("NOT_VISIBLE");
  const mappingCounts = new Map<string, number>();
  for (const row of rows)
    if (row.ledgerMemberId !== null)
      mappingCounts.set(
        row.ledgerMemberId,
        (mappingCounts.get(row.ledgerMemberId) ?? 0) + 1,
      );
  const people = rows.map((p) => {
    const mappingReasonCode =
      p.ledgerMemberId === null
        ? "MISSING_LEDGER_MEMBER"
        : p.ledgerTripId !== trip
          ? "CROSS_TRIP_MAPPING"
          : mappingCounts.get(p.ledgerMemberId) !== 1
            ? "AMBIGUOUS_LEDGER_MEMBER"
            : p.personId !== p.ledgerMemberId
              ? "A1_IDENTITY_MISMATCH"
              : null;
    const role =
      p.role === "owner"
        ? "OWNER"
        : p.role === "organizer"
          ? "ORGANIZER"
          : p.role === "member" || p.role === "group_member"
            ? "MEMBER"
            : null;
    return {
      personId: p.personId,
      ledgerMemberId: mappingReasonCode ? null : p.ledgerMemberId,
      memberMappingStatus: mappingReasonCode
        ? ("UNAVAILABLE" as const)
        : ("VERIFIED" as const),
      mappingReasonCode,
      displayName: p.displayName,
      role,
      participationActive: p.participationActive,
      participationRevision: p.participationRevision,
    };
  });
  const rosterHash = await coreHashValue(
    "otr-trip-roster-v1",
    { actorAccountId: actor, tripId: trip, people },
    hash,
  );
  return rosterSnapshotSchema.parse({
    actorAccountId: actor,
    tripId: trip,
    rosterHash,
    complete: true,
    memberMappingsComplete: people.every((p) => p.memberMappingStatus === "VERIFIED"),
    people,
    memberMappingHash: await coreHashValue(
      "otr-trip-ledger-member-mapping-v1",
      {
        actorAccountId: actor,
        tripId: trip,
        rosterHash,
        mappings: people.map(
          ({ personId, ledgerMemberId, memberMappingStatus, mappingReasonCode }) => ({
            personId,
            ledgerMemberId,
            memberMappingStatus,
            mappingReasonCode,
          }),
        ),
      },
      hash,
    ),
  });
}
export async function tripPeopleBoundary(
  request: Request,
  actor: string,
  canRead: (actor: string, trip: string) => Promise<boolean>,
  read?: {
    people?(actor: string, trip: string, memberAccessPersonId?: string, includeActorRole?: true): Promise<unknown>;
  },
  existingPersonV2?: true,
  memberAccessEnabled?: true,
  additivePersonAvailable?: () => Promise<boolean>,
) {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
      Vary: `Authorization, ${tripActorRoleHeader}`,
      },
    });
  const fail = (status: number, code: string) =>
    reply(status, { error: { code, message: code } });
  const url = new URL(request.url),
    match = /^\/v2\/trips\/([^/]+)\/people$/.exec(url.pathname);
  const personInput = request.headers.get(memberAccessCommandPersonHeader);
  const includeActorRole = request.headers.get(tripActorRoleHeader) === "1";
  if (request.method !== "GET") return fail(405, "METHOD_NOT_ALLOWED");
  if (
    !match ||
    !coreUuid.safeParse(match[1]).success ||
    (personInput !== null && !coreUuid.safeParse(personInput).success) ||
    url.search ||
    request.body !== null
  )
    return fail(400, "INVALID_PAYLOAD");
  try {
    if (!(await canRead(actor, match[1]))) return fail(403, "FORBIDDEN");
    if (!read?.people) return fail(503, "CAPABILITY_UNAVAILABLE");
    if (personInput && !memberAccessEnabled) return fail(503, "CAPABILITY_UNAVAILABLE");
    const raw = await (includeActorRole
      ? read.people(actor, match[1], personInput ?? undefined, true)
      : personInput ? read.people(actor, match[1], personInput) : read.people(actor, match[1]));
    const rosterSchema = includeActorRole ? tripActorRoleRosterSchema : rosterSnapshotSchema;
    const result = personInput
      ? rosterSchema.safeExtend({ memberAccess: coreMemberAccessInputSchema.nullable() }).parse(raw)
      : rosterSchema.parse(raw);
    if (includeActorRole) {
      const role = tripActorRoleSchema.parse((result as { actorRole?: unknown }).actorRole);
      if (role.actorAccountId !== actor || role.tripId !== match[1])
        return fail(503, "RESULT_MISMATCH");
    }
    if (personInput) {
      const input = coreMemberAccessInputSchema.nullable().parse(
        (result as { memberAccess?: unknown }).memberAccess,
      );
      if (input && (input.actorAccountId !== actor || input.tripId !== match[1] ||
        input.personId !== personInput || input.targetAccountId === actor))
        return fail(503, "RESULT_MISMATCH");
    }
    if (result.actorAccountId !== actor || result.tripId !== match[1])
      return fail(503, "RESULT_MISMATCH");
    const version = request.headers.get(personCloudCreateVersionHeader);
    return reply(200, {
      ...result,
      ...(version === "3" && await additivePersonAvailable?.()
        ? { additivePersonV3: true }
        : {}),
      ...(existingPersonV2 === true &&
      (version === "2" || version === "3")
        ? { existingPersonV2 }
        : {}),
    });
  } catch (error) {
    return error instanceof Error && error.message === "NOT_VISIBLE"
      ? fail(403, "NOT_VISIBLE")
      : fail(503, "CAPABILITY_UNAVAILABLE");
  }
}

export async function tripMemberProfileDisplayNamesBoundary(
  request: Request,
  actor: string,
  read?: (actor: string, trip: string) => Promise<unknown>,
) {
  const url = new URL(request.url), match = /^\/v2\/trips\/([^/]+)\/people\/display-names$/.exec(url.pathname);
  const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
  const fail = (status: number) => new Response(null, { status, headers });
  if (request.method !== "GET") return fail(405);
  if (!match || !coreUuid.safeParse(match[1]).success || url.search || request.body !== null) return fail(400);
  if (!read) return fail(503);
  try {
    const tripId = match[1];
    const result = tripMemberProfileDisplayNamesResponse.parse({ tripId, people: await read(actor, tripId) });
    return Response.json(result, { headers });
  } catch (error) {
    const denied = (error as { code?: string } | null)?.code === "42501" ||
      (error instanceof Error && error.message === "NOT_VISIBLE");
    return fail(denied ? 403 : 503);
  }
}
