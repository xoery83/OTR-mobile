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
