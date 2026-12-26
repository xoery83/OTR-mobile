import { expect, it } from "vitest";
import {
  dayHeaderDestinationRead,
  resolveDayHeaderDestination,
} from "./dayHeaderDestinationRead";
const none = { kind: "unresolved", label: null, source: "none" };
const stay = (
  id = "stay",
  start = "2026-10-27",
  end = "2026-10-30",
  city = "Nelson",
  region = "Nelson",
) =>
  ({
    itemId: id,
    tripId: "trip",
    family: "P3",
    title: "SkyCity Hotel",
    itemRevision: 1,
    hidden: false,
    status: "planned",
    visibility: "GROUP",
    participation: { mode: "WHOLE_GROUP", personIds: [] },
    schedule: { start: { localDate: start }, end: { localDate: end } },
    place: {
      qualification: "QUALIFIED",
      latitude: 1,
      longitude: 2,
      acceptedAddressLocality: city,
      acceptedAddressRegion: region,
      acceptedAddressCountry: "New Zealand",
    },
  }) as any;
const read = (items: any[]) => ({
  tripId: "trip",
  accountId: "viewer",
  generation: 1,
  items,
});
it.each(["2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30"])(
  "uses only a qualified covering Stay, including empty nights and checkout base: %s",
  (date) => {
    expect(resolveDayHeaderDestination(read([stay()]), date)).toEqual({
      kind: "single",
      source: "stay",
      label: "Nelson",
    });
  },
);
it("does not extend a Stay to unrelated empty days", () => {
  expect(resolveDayHeaderDestination(read([stay()]), "2026-10-31")).toEqual(none);
});
it("resolves same-day check-out/check-in with different structured area identities and collapses the same city", () => {
  const from = stay("first", "2026-10-26", "2026-10-28", "Auckland", "Auckland"),
    to = stay("second", "2026-10-28", "2026-10-30");
  expect(resolveDayHeaderDestination(read([from, to]), "2026-10-28")).toEqual({
    kind: "route",
    source: "stay",
    label: "Auckland → Nelson",
  });
  expect(
    resolveDayHeaderDestination(
      read([to, stay("third", "2026-10-26", "2026-10-28")]),
      "2026-10-28",
    ),
  ).toEqual({ kind: "single", source: "stay", label: "Nelson" });
});
it("keeps overlapping conflicting cities unresolved, including homonyms in different regions", () => {
  expect(
    resolveDayHeaderDestination(
      read([stay(), stay("other", "2026-10-27", "2026-10-30", "Auckland", "Auckland")]),
      "2026-10-28",
    ),
  ).toEqual(none);
  expect(
    resolveDayHeaderDestination(
      read([
        stay("a", undefined, undefined, "Springfield", "Illinois"),
        stay("b", undefined, undefined, "Springfield", "Massachusetts"),
      ]),
      "2026-10-28",
    ),
  ).toEqual(none);
});
it("never infers a city from address text, coordinates, or an incomplete area", () => {
  const qualified = stay();
  for (const place of [
    {
      qualification: "QUALIFIED",
      authoredLabel: "Nelson Airport",
      acceptedAddress: "Nelson, New Zealand",
      latitude: 1,
      longitude: 2,
    },
    { ...qualified.place, acceptedAddressCountry: undefined },
  ])
    expect(
      resolveDayHeaderDestination(read([{ ...qualified, place }]), "2026-10-28"),
    ).toEqual(none);
});
it("does not leak private, selected-member, hidden, cancelled or foreign Trip places into the Header", () => {
  for (const change of [
    { visibility: "PRIVATE" },
    { visibility: "SELECTED_PERSONS" },
    { participation: { mode: "SELF" } },
    { participation: { mode: "SELECTED_MEMBERS" } },
    { hidden: true },
    { status: "cancelled" },
    { tripId: "foreign" },
  ])
    expect(
      resolveDayHeaderDestination(read([{ ...stay(), ...change }]), "2026-10-28"),
    ).toEqual(none);
});
it("uses region only when its accepted country-qualified locality is absent", () => {
  const item = stay();
  delete item.place.acceptedAddressLocality;
  expect(resolveDayHeaderDestination(read([item]), "2026-10-28")).toEqual({
    kind: "single",
    source: "stay",
    label: "Nelson",
  });
});
it("overlays by stable Item ID, keeps viewer scope and has no cross-Account derived cache", () => {
  const old = stay(),
    current = stay();
  current.place.acceptedAddressLocality = "Auckland";
  const result = dayHeaderDestinationRead({
    scope: { tripId: "trip", accountId: "viewer", generation: 2 },
    observed: { projection: { version: 2, tripId: "trip", items: [old] } },
    localManual: { items: [current] },
  } as any)!;
  expect(result.items).toEqual([current]);
  expect(result.generation).toBe(2);
  expect(resolveDayHeaderDestination(result, "2026-10-28").label).toBe("Auckland");
  expect(resolveDayHeaderDestination(read([]), "2026-10-28")).toEqual(none);
});

const plan = (id = "plan", city = "Auckland", date = "2026-11-05") => ({
  ...stay(id, date, date, city, city),
  family: "P1",
  title: "Harbour Walk QA",
});
it("uses ordinary saved P1 locality for its own day like P3 without reading street text", () => {
  expect(resolveDayHeaderDestination(read([plan()]), "2026-11-05")).toEqual({
    kind: "single",
    source: "activity",
    label: "Auckland",
  });
  expect(resolveDayHeaderDestination(read([plan()]), "2026-11-06")).toEqual(none);
});
it("keeps a qualified Stay base ahead of P1 and refuses conflicting or private activity cities", () => {
  expect(
    resolveDayHeaderDestination(
      read([stay("base", "2026-11-05", "2026-11-07"), plan()]),
      "2026-11-05",
    ),
  ).toEqual({ kind: "single", source: "stay", label: "Nelson" });
  expect(
    resolveDayHeaderDestination(
      read([plan(), plan("other", "Wellington")]),
      "2026-11-05",
    ),
  ).toEqual(none);
  for (const change of [
    { visibility: "PRIVATE" },
    { visibility: "SELECTED_PERSONS" },
    { participation: { mode: "SELF" } },
    { participation: { mode: "SELECTED_MEMBERS" } },
    { hidden: true },
    { status: "cancelled" },
    { status: "skipped" },
    { tripId: "foreign" },
    {
      place: {
        authoredLabel: "181 Westhaven Dr, Auckland",
        acceptedAddress: "181 Westhaven Dr, Auckland",
      },
    },
  ])
    expect(
      resolveDayHeaderDestination(read([{ ...plan(), ...change }]), "2026-11-05"),
    ).toEqual(none);
});
it("resolves only the explicit P1 civil span, never an inferred nearby day or invalid end", () => {
  const item = plan();
  item.schedule.end.localDate = "2026-11-07";
  expect(resolveDayHeaderDestination(read([item]), "2026-11-06").label).toBe("Auckland");
  item.schedule.end.localDate = "2026-11-04";
  expect(resolveDayHeaderDestination(read([item]), "2026-11-05")).toEqual(none);
});

const authoredPlace = (city?: string, region?: string) => ({
  qualification: "TEXT_ONLY",
  authoredAddressCountry: "New Zealand",
  authoredAddressLocality: city,
  authoredAddressRegion: region,
});

it("uses whole-group authored stays through checkout, ahead of activities, with a route on moving day", () => {
  const from = {
    ...stay("first", "2026-10-26", "2026-10-28"),
    place: authoredPlace("Mārahau"),
  };
  const to = {
    ...stay("next", "2026-10-28", "2026-10-30"),
    place: authoredPlace(undefined, "Tasman"),
  };
  const trip = read([from, to, plan("activity", "Nelson", "2026-10-28")]);
  expect(resolveDayHeaderDestination(trip, "2026-10-27").label).toBe("Mārahau");
  expect(resolveDayHeaderDestination(trip, "2026-10-28")).toEqual({
    kind: "route",
    source: "stay",
    label: "Mārahau → Tasman",
  });
  expect(resolveDayHeaderDestination(trip, "2026-10-30").label).toBe("Tasman");
  expect(resolveDayHeaderDestination(trip, "2026-10-31")).toEqual(none);
});

it("uses a unique whole-group authored activity without blending addresses or exposing subgroup places", () => {
  const activity = { ...plan(), place: authoredPlace(" Rural Town ") };
  const resolve = (...items: any[]) =>
    resolveDayHeaderDestination(read(items), "2026-11-05");
  expect(resolve(activity)).toEqual({
    kind: "single",
    source: "activity",
    label: "Rural Town",
  });
  expect(resolve(activity, plan("other", "Wellington"))).toEqual(none);
  expect(resolve({ ...activity, visibility: "PRIVATE" })).toEqual(none);
  expect(resolve({ ...activity, participation: { mode: "SELECTED_MEMBERS" } })).toEqual(
    none,
  );
  const partial = {
    ...activity.place,
    authoredAddressCountry: " ",
    acceptedAddressCountry: "New Zealand",
  };
  expect(resolve({ ...activity, place: partial })).toEqual(none);
  expect(
    resolve({ ...activity, place: { ...activity.place, ...plan().place } }).label,
  ).toBe("Auckland");
});
