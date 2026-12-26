import { destinationEvidence } from "./dayDestination";
import { expect, it } from "vitest";
import { generateJourneyRecap, recapFactsSchema } from "./journeyRecap";
import type { JourneySnapshotItem } from "./journeySnapshot";

const root = {
  id: "trip",
  name: "Synthetic",
  startDate: "2026-12-01",
  endDate: "2026-12-05",
};
function item(
  id: string,
  family: string,
  start: string,
  end: string,
  locality?: string,
  region?: string,
) {
  return {
    itemId: id,
    itemRevision: 1,
    tripId: root.id,
    family,
    status: "planned",
    hidden: false,
    title: "Untrusted title",
    visibility: "GROUP",
    participation: { mode: "WHOLE_GROUP", personIds: [] },
    schedule: { start: { localDate: start }, end: { localDate: end } },
    place: locality && {
      acceptedAddressLocality: locality,
      acceptedAddressRegion: region,
      acceptedAddressCountry: "New Zealand",
    },
  } as unknown as JourneySnapshotItem;
}
it("counts six authorized roots once and never treats categories or nights as destinations", async () => {
  const items = ["P1", "P2", "P3", "P4", "P5", "P6"].map((family, index) =>
    item(String(index), family, root.startDate, root.endDate),
  );
  const facts = await generateJourneyRecap(root, [...items, items[2]], 7);
  expect(recapFactsSchema.parse(facts)).toEqual(facts);
  expect(facts).toMatchObject({
    calendar: { days: 5 },
    itemCount: 6,
    participantCount: 7,
    counts: { activity: 2, flight: 1, stay: 1, car: 1, transport: 1 },
    footprint: { mode: "none" },
  });
});
it("applies same-id overrides before filtering and excludes non-group locations from the footprint", async () => {
  const original = item("one", "P1", root.startDate, root.startDate, "Place A");
  const two = item("two", "P3", root.startDate, root.endDate, "Private Place");
  const facts = await generateJourneyRecap(
    root,
    [
      original,
      { ...original, status: "cancelled" },
      { ...two, visibility: "PRIVATE" },
      { ...original, tripId: "foreign", itemId: "foreign" },
    ] as JourneySnapshotItem[],
    null,
  );
  expect(facts.itemCount).toBe(1);
  expect(facts.footprint.mode).toBe("none");
});
it("keeps both legs of a genuine return itinerary and starts the stage on check-in day", async () => {
  const facts = await generateJourneyRecap(
    root,
    [
      item("a", "P3", "2026-12-01", "2026-12-03", "A"),
      item("b", "P3", "2026-12-03", "2026-12-05", "B"),
      item("c", "P3", "2026-12-05", "2026-12-06", "A"),
    ],
    4,
  );
  expect(facts.footprint).toEqual({
    mode: "stages",
    partial: false,
    destinationCount: 2,
    total: 3,
    stages: [
      { start: "2026-12-01", end: "2026-12-02", name: "A" },
      { start: "2026-12-03", end: "2026-12-04", name: "B" },
      { start: "2026-12-05", end: "2026-12-05", name: "A" },
    ],
  });
});
it.each([
  [[1, 2, 3], "stages"],
  [[2, 3, 4], "stages"],
  [[1, 2], "places"],
  [[1, 3, 4, 5], "places"],
] as const)(
  "uses the coverage threshold only after continuity qualification (%j)",
  async (days, mode) => {
    const facts = await generateJourneyRecap(
      root,
      days.map((day) =>
        item(
          String(day),
          "P1",
          `2026-12-0${day}`,
          `2026-12-0${day}`,
          day % 2 ? "A" : "B",
        ),
      ),
      null,
    );
    expect(facts.footprint.mode).toBe(mode);
    if (facts.footprint.mode === "stages") expect(facts.footprint.partial).toBe(true);
  },
);
it("keeps one city for overlapping same-city stays and never overwrites a conflicting night with an activity", async () => {
  const stay = item("one", "P3", root.startDate, root.endDate, "Springfield", "Region A");
  expect(
    (await generateJourneyRecap(root, [stay, { ...stay, itemId: "another" }], null))
      .footprint,
  ).toEqual({ mode: "single", name: "Springfield" });
  expect(
    (
      await generateJourneyRecap(
        root,
        [
          stay,
          item("two", "P3", root.startDate, root.endDate, undefined),
          item("activity", "P1", root.startDate, root.endDate, "Too optimistic"),
        ],
        null,
      )
    ).footprint,
  ).toEqual({ mode: "none" });
});
it("does not cap item counts at the legacy tag limit, even in a 90-day itinerary", async () => {
  const facts = await generateJourneyRecap(
    { ...root, endDate: "2027-02-28" },
    Array.from({ length: 1000 }, (_, index) =>
      item(String(index), "P3", root.startDate, "2027-02-28", "A"),
    ),
    1,
  );
  expect(facts).toMatchObject({
    itemCount: 1000,
    calendar: { days: 90 },
    footprint: { mode: "single", name: "A" },
  });
});

function authored(
  id: string,
  family: "P1" | "P3",
  start: string,
  end: string,
  locality?: string,
  region?: string,
): JourneySnapshotItem {
  return {
    ...item(id, family, start, end),
    place: {
      qualification: "TEXT_ONLY",
      authoredAddressCountry: "New Zealand",
      authoredAddressLocality: locality,
      authoredAddressRegion: region,
    },
  };
}

it.each(["P1", "P3"] as const)(
  "shares %s authored evidence with day headers and prefers an intact accepted area",
  async (family) => {
    const entry = authored(
      "one",
      family,
      root.startDate,
      root.endDate,
      " Town ",
      "Region",
    );
    expect(destinationEvidence(entry, root.id)?.area?.label).toBe("Town");
    expect((await generateJourneyRecap(root, [entry], 7)).footprint).toEqual({
      mode: "single",
      name: "Town",
    });
    entry.place!.acceptedAddressCountry = "New Zealand";
    entry.place!.acceptedAddressRegion = "Accepted region";
    expect((await generateJourneyRecap(root, [entry], 7)).footprint).toEqual({
      mode: "single",
      name: "Accepted region",
    });
  },
);
it.each(["P1", "P3"] as const)(
  "keeps an unconfirmed provider draft out of %s destinations",
  async (family) => {
    const entry = authored("draft", family, root.startDate, root.endDate, "Town");
    entry.place!.spatialProvenanceRefs = {
      source: "APPLE_USER_SELECTED_DRAFT",
      acceptance: "UNACCEPTED_PROVIDER_DRAFT",
    };
    expect(destinationEvidence(entry, root.id)?.area).toBeNull();
    expect((await generateJourneyRecap(root, [entry], 7)).footprint.mode).toBe("none");
  },
);
it("never combines partial sources or parses a free-text address", async () => {
  const entry = authored("one", "P3", root.startDate, root.endDate, "Town");
  entry.place!.authoredAddressCountry = " ";
  entry.place!.acceptedAddressCountry = "New Zealand";
  entry.place!.authoredAddress = "Town, New Zealand";
  expect((await generateJourneyRecap(root, [entry], 7)).footprint.mode).toBe("none");
});
it("preserves a gap occupied only by a subgroup and excludes private activities", async () => {
  const a = authored("a", "P3", "2026-12-01", "2026-12-02", "A");
  const b = authored("b", "P3", "2026-12-04", "2026-12-05", undefined, "B");
  const c = authored("c", "P3", "2026-12-05", "2026-12-06", "C");
  const excluded = authored("subgroup", "P3", "2026-12-02", "2026-12-04", "Subgroup");
  const personal = authored("private", "P1", "2026-12-03", "2026-12-03", "Private");
  const facts = await generateJourneyRecap(
    root,
    [
      a,
      b,
      c,
      { ...excluded, participation: { mode: "SELECTED_MEMBERS", personIds: ["member"] } },
      { ...personal, visibility: "PRIVATE" },
    ] as JourneySnapshotItem[],
    7,
  );
  expect(facts.itemCount).toBe(5);
  expect(facts.footprint).toEqual({ mode: "places", names: ["A", "B", "C"], total: 3 });
});
it("resolves a continuous stay change across accepted and authored sources", async () => {
  const facts = await generateJourneyRecap(
    root,
    [
      item("one", "P3", root.startDate, "2026-12-03", "A"),
      authored("two", "P3", "2026-12-03", root.endDate, "B"),
    ],
    7,
  );
  expect(facts.footprint).toMatchObject({
    mode: "stages",
    partial: false,
    destinationCount: 2,
    stages: [
      { name: "A", end: "2026-12-02" },
      { name: "B", start: "2026-12-03" },
    ],
  });
});
