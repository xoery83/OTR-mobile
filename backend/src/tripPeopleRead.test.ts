import { randomUUID, createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { tripActorRoleHeader } from "../../src/domain/trip/tripPersonCloudCreate";
import { projectTripRoster, tripMemberProfileDisplayNamesBoundary, tripPeopleBoundary } from "./tripPeopleRead";
const actor = randomUUID(),
  trip = randomUUID(),
  person = randomUUID();
const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const row = {
  personId: person,
  tripId: trip,
  ledgerMemberId: person,
  ledgerTripId: trip,
  authority: "JOURNEY_MEMBERS_A1",
  displayName: "Same Name",
  role: "owner",
  participationActive: true,
  participationRevision: 1,
};
it("proves A1 mapping from its owning evidence and binds actor/Trip/roster", async () => {
  const a = await projectTripRoster([row], actor, trip, hash);
  expect(a.people[0]).toMatchObject({
    personId: person,
    ledgerMemberId: person,
    memberMappingStatus: "VERIFIED",
    mappingReasonCode: null,
    role: "OWNER",
  });
  expect(a.memberMappingsComplete).toBe(true);
  expect(
    (await projectTripRoster([row], randomUUID(), trip, hash)).memberMappingHash,
  ).not.toBe(a.memberMappingHash);
});
it.each([
  ["group_member", "MEMBER"],
  ["member", "MEMBER"],
  ["organizer", "ORGANIZER"],
  ["toString", null],
  ["unknown", null],
])("projects the authoritative role %s without guessing", async (role, expected) => {
  const result = await projectTripRoster([{ ...row, role }], actor, trip, hash);
  expect(result.people[0].role).toBe(expected);
});
it.each([
  [{ ledgerMemberId: null, ledgerTripId: null }, "MISSING_LEDGER_MEMBER"],
  [{ ledgerMemberId: randomUUID() }, "A1_IDENTITY_MISMATCH"],
  [{ ledgerTripId: randomUUID() }, "CROSS_TRIP_MAPPING"],
])("returns unavailable for unproven mapping %j", async (changes, reason) => {
  const a = await projectTripRoster([{ ...row, ...changes }], actor, trip, hash);
  expect(a.people[0]).toMatchObject({
    ledgerMemberId: null,
    memberMappingStatus: "UNAVAILABLE",
    mappingReasonCode: reason,
  });
  expect(a.memberMappingsComplete).toBe(false);
});
it("does not infer mappings from duplicate display names or reuse an ambiguous Member", async () => {
  const other = randomUUID(),
    a = await projectTripRoster(
      [row, { ...row, personId: other, ledgerMemberId: other }],
      actor,
      trip,
      hash,
    );
  expect(a.people.map((p) => p.ledgerMemberId).sort()).toEqual([person, other].sort());
  const b = await projectTripRoster(
    [row, { ...row, personId: other }],
    actor,
    trip,
    hash,
  );
  expect(b.people.every((p) => p.memberMappingStatus === "UNAVAILABLE")).toBe(true);
  await expect(
    projectTripRoster([{ ...row, tripId: randomUUID() }], actor, trip, hash),
  ).rejects.toThrow("NOT_VISIBLE");
});
it("rejects query forgery and denies before invoking the owning reader", async () => {
  const people = vi.fn(),
    canRead = vi.fn().mockResolvedValue(false),
    path = `https://local.test/v2/trips/${trip}/people`;
  expect(
    (
      await tripPeopleBoundary(new Request(path + "?actor=forged"), actor, canRead, {
        people,
      })
    ).status,
  ).toBe(400);
  expect(
    (await tripPeopleBoundary(new Request(path), actor, canRead, { people })).status,
  ).toBe(403);
  expect(people).not.toHaveBeenCalled();
});


it("announces Person v2 only to opted-in readers with the write port installed", async () => {
  const snapshot = await projectTripRoster([row], actor, trip, hash);
  const read = { people: async () => snapshot };
  const path = `https://local.test/v2/trips/${trip}/people`;
  const get = (optIn: boolean, enabled?: true) => tripPeopleBoundary(
    new Request(path, optIn ? { headers: { "OTR-Person-Create-Version": "2" } } : {}),
    actor, async () => true, read, enabled,
  );
  expect(await (await get(false, true)).json()).toEqual(snapshot);
  expect(await (await get(true)).json()).toEqual(snapshot);
  expect(await (await get(true, true)).json()).toEqual({ ...snapshot, existingPersonV2: true });
});

it("returns an exact self-role only to authorized role-aware People readers", async () => {
  const roster = await projectTripRoster([{ ...row, role: "group_member" }], actor, trip, hash);
  const actorRole = {
    actorAccountId: actor, tripId: trip, personId: person, role: "ORGANIZER",
    epoch: randomUUID(), accessRevision: 4,
  };
  const people = vi.fn(async (_actor, _trip, _personId, includeActorRole) =>
    includeActorRole ? { ...roster, actorRole } : roster);
  const read = (optIn: boolean, allowed = true) => tripPeopleBoundary(
    new Request(`https://fixture.invalid/v2/trips/${trip}/people`, {
      headers: optIn ? { [tripActorRoleHeader]: "1" } : {},
    }), actor, async () => allowed, { people },
  );
  expect((await read(true, false)).status).toBe(403);
  expect(people).not.toHaveBeenCalled();
  expect(await (await read(false)).json()).toEqual(roster);
  expect(await (await read(true)).json()).toEqual({ ...roster, actorRole });
  expect(people).toHaveBeenLastCalledWith(actor, trip, undefined, true);
  people.mockResolvedValueOnce({
    ...roster, actorRole: { ...actorRole, actorAccountId: randomUUID() },
  });
  expect((await read(true)).status).toBe(503);
});

it("negotiates one member command input only on the existing scoped People route", async () => {
  const roster = await projectTripRoster([row], actor, trip, hash);
  const targetPersonId = randomUUID();
  const input = { actorAccountId: actor, tripId: trip, personId: targetPersonId,
    targetAccountId: randomUUID(), canRemove: true, canSetOrganizer: false,
    coreReference: { epoch: randomUUID(), revision: 10, accessRevision: 4 } };
  const people = vi.fn(async (_actor: string, _trip: string, requested?: string) =>
    requested ? { ...roster, memberAccess: input } : roster);
  const path = `https://local.test/v2/trips/${trip}/people`;
  const get = (personId?: string, enabled?: true, allowed = true) => tripPeopleBoundary(
    new Request(path, personId ? { headers: { "OTR-Member-Access-Person": personId } } : {}),
    actor, async () => allowed, { people }, undefined, enabled,
  );
  expect((await get(targetPersonId)).status).toBe(503);
  expect((await get(targetPersonId, true, false)).status).toBe(403);
  expect(people).not.toHaveBeenCalled();
  expect(await (await get()).json()).toEqual(roster);
  expect(await (await get(targetPersonId, true)).json()).toEqual({ ...roster, memberAccess: input });
  expect((await get(randomUUID(), true)).status).toBe(503);
});

it("advertises the additive contract only to a v3 reader when both owning ports are available", async () => {
  const snapshot = await projectTripRoster([row], actor, trip, hash);
  const available = vi.fn(async () => true);
  const read = (version: string) => tripPeopleBoundary(
    new Request(`https://fixture.invalid/v2/trips/${trip}/people`, { headers: { "OTR-Person-Create-Version": version } }),
    actor, async () => true, { people: async () => snapshot }, true, undefined, available,
  );
  expect(await (await read("2")).json()).toEqual({ ...snapshot, existingPersonV2: true });
  expect(available).not.toHaveBeenCalled();
  expect(await (await read("3")).json()).toEqual({ ...snapshot, additivePersonV3: true, existingPersonV2: true });
  available.mockResolvedValue(false);
  expect(await (await read("3")).json()).toEqual({ ...snapshot, existingPersonV2: true });
});

it("serves the display name projection with account scope and private cache headers", async () => {
  const tripId = randomUUID();
  const accountId = randomUUID(), personId = randomUUID();
  const request = new Request(`https://fixture.invalid/v2/trips/${tripId}/people/display-names`);
  const reader = vi.fn(async (_actor: string, _tripId: string) => [{ personId, displayName: "Organizer" }]);
  const response = await tripMemberProfileDisplayNamesBoundary(request, accountId, reader);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ tripId, people: [{ personId, displayName: "Organizer" }] });
  expect(reader).toHaveBeenCalledExactlyOnceWith(accountId, tripId);
  expect((await tripMemberProfileDisplayNamesBoundary(request, accountId, async () => {
    throw Object.assign(Error(), { code: "42501" });
  })).status).toBe(403);
  expect((await tripMemberProfileDisplayNamesBoundary(request, accountId, async () =>
    [{ personId, displayName: "Organizer", legalName: "Private field" }])).status).toBe(503);
});
