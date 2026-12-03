import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { manualP1ParticipantsReady, p1SharedParticipantsReady } from "./p1SharedParticipantQualification";
import type { CoreCommand } from "@/domain/trip/tripCoreV2Commands";
import type { TripPerson } from "@/domain/trip/person";
import type { CoreAcceptedSnapshot } from "../repositories/tripCoreV2Repository";
const trip = randomUUID(),
  formal = randomUUID(),
  local = randomUUID();
const persons: TripPerson[] = [
  { tripId: trip, personId: formal, displayName: "Owner", participation: null },
  {
    tripId: trip,
    personId: local,
    displayName: "Private local name",
    participation: null,
    localState: "LOCAL_PENDING",
  },
];
const command = (participation: unknown) =>
  ({
    tripId: trip,
    target: { kind: "ITEM", id: randomUUID() },
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: { participation },
  }) as CoreCommand;
it("withholds Whole Group instead of silently dropping local-only named travelers", () => {
  const c = command({ mode: "WHOLE_GROUP", people: [], selfPersonId: null });
  expect(p1SharedParticipantsReady(c, persons)).toBe(false);
  expect(persons[1].displayName).toBe("Private local name");
});
it("keeps ordinary Everyone independent of a terminal local Person while retaining named dependencies", () => {
  const c = command({ mode: "WHOLE_GROUP", people: [], selfPersonId: null });
  c.command = "CREATE_ITEM";
  c.payload = { ...c.payload as object, family: "P3", acl: { visibility: "GROUP", people: [] } };
  const blocked = { ...persons[1], localState: "LOCAL_SYNC_BLOCKED" as const };
  expect(p1SharedParticipantsReady(c, [persons[0], blocked])).toBe(true);
  expect(p1SharedParticipantsReady(c, persons)).toBe(false);
  expect(p1SharedParticipantsReady(c, [blocked])).toBe(false);
  c.payload = { ...c.payload as object, acl: { visibility: "SELECTED_PERSONS", people: [local] } };
  expect(p1SharedParticipantsReady(c, [persons[0], blocked])).toBe(false);
  c.payload = { ...c.payload as object, participation: { mode: "SELECTED_MEMBERS", people: [local], selfPersonId: null } };
  expect(p1SharedParticipantsReady(c, [persons[0], blocked])).toBe(false);
});

it("requires every selected identity already shared and exact Trip scoped", () => {
  expect(
    p1SharedParticipantsReady(
      command({ mode: "SELECTED_MEMBERS", people: [formal, local], selfPersonId: null }),
      persons,
    ),
  ).toBe(false);
  expect(
    p1SharedParticipantsReady(
      command({ mode: "SELECTED_MEMBERS", people: [formal], selfPersonId: null }),
      persons,
    ),
  ).toBe(true);
  expect(
    p1SharedParticipantsReady(
      command({ mode: "SELF", people: [], selfPersonId: formal }),
      persons.map((p) => ({ ...p, tripId: randomUUID() })),
    ),
  ).toBe(false);
});

it("holds explicit pending local people outside the certificate and rejects cross-scope snapshots", async () => {
  const accountId = randomUUID();
  const c = command({ mode: "WHOLE_GROUP", people: [], selfPersonId: null });
  c.command = "CREATE_ITEM";
  c.payload = { ...c.payload as object, family: "P1" };
  const accepted = {
    actor: { active: true, accountId, tripId: trip, personId: formal },
    participatingPersonIds: [formal],
  } as CoreAcceptedSnapshot;
  const reader = (persons: TripPerson[]) => ({
    listTripPersons: async () => [],
    listLocalPendingPersonIds: async () => persons
      .filter(({ localState }) => localState === "LOCAL_PENDING").map(({ personId }) => personId),
  });
  const check = (snapshot: CoreAcceptedSnapshot, roster: TripPerson[]) =>
    manualP1ParticipantsReady(c, accountId, reader(roster), async () => snapshot);
  await expect(check(accepted, [])).resolves.toBe(true);
  await expect(check(accepted, persons)).resolves.toBe(false);
  await expect(check({ ...accepted, participatingPersonIds: [formal, local] }, persons))
    .resolves.toBe(true);
  await expect(check({ ...accepted, actor: { ...accepted.actor, tripId: randomUUID() } }, []))
    .resolves.toBe(false);
  await expect(manualP1ParticipantsReady(c, randomUUID(), reader(persons), async () => accepted))
    .resolves.toBe(false);

  c.payload = { ...c.payload as object, participation: { mode: "SELECTED_MEMBERS", people: [local], selfPersonId: null } };
  await expect(check(accepted, persons)).resolves.toBe(false);
});
