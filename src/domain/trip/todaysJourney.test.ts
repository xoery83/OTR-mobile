import { expect, it } from "vitest";
import {
  selectTodaysJourney,
  selectTodaysJourneyRows,
  type TodayItem,
} from "./todaysJourney";
import type { CoreDayRow } from "./tripCoreV2Day";
import type { CoreFlightDayProjection } from "./tripCoreV2DayFeed";

const clock = { now: "2026-10-16T01:00:00Z", zone: "Pacific/Auckland" };
const row = (id: string, instant?: string, family = "P1"): CoreDayRow => ({
  itemRef: id,
  rowKey: { itemId: id, projectionRole: "START", localDate: "2026-10-16" },
  itemRevision: 1,
  projectionVersion: 2,
  certificateGeneration: 0,
  family,
  title: id,
  status: "planned",
  position: instant ? "TIMELINE" : "TNS",
  ...(instant ? { displayTime: { instant, comparable: true, quality: "EXACT" } } : {}),
  capabilities: {
    canEdit: false,
    canManageParticipation: false,
    canManageVisibility: false,
    canCancel: false,
    canHide: false,
    canRestore: false,
    canLinkBooking: false,
    canLinkEntitlement: false,
    canAttachDocument: false,
  },
});
const projection = (
  rows: CoreDayRow[],
  stays: { id: string; start: string; end: string }[] = [],
) =>
  ({
    query: (date: string, zone: string) => ({
      date,
      zone,
      timed: [],
      nonComparable: [],
      unresolved: [],
      coreRows: rows,
    }),
    events: stays.map((stay) => ({
      id: stay.id,
      boundaries: [
        { role: "START", local_date: stay.start },
        { role: "END", local_date: stay.end },
      ],
    })),
  }) as unknown as CoreFlightDayProjection;
it("queries Trip-local today, selects exact next and caps distinct later in owning order", () => {
  const rows = [
    row("old", "2026-10-16T00:00:00Z"),
    row("next", "2026-10-16T02:00:00Z"),
    row("next", "2026-10-16T03:00:00Z"),
    ...["b", "c", "d", "e"].map((id) => row(id)),
  ];
  const result = selectTodaysJourney(projection(rows), clock)!;
  expect(result.date).toBe("2026-10-16");
  expect(result.primary?.itemRef).toBe("next");
  expect(result.primaryKind).toBe("UPCOMING");
  expect(result.later.map((r) => r.itemRef)).toEqual(["b", "c", "d"]);
});
it("never ranks estimated or non-comparable timing as upcoming", () => {
  const estimated = row("estimate", "2026-10-16T02:00:00Z");
  estimated.displayTime!.quality = "ESTIMATED";
  const result = selectTodaysJourney(projection([estimated, row("flexible")]), clock)!;
  expect(result.primaryKind).toBe("PLANS");
  expect(result.primary?.itemRef).toBe("estimate");
});
it("preserves free-day baseline and rejects missing/invalid zone without guessing device time", () => {
  expect(selectTodaysJourney(projection([]), clock)?.primaryKind).toBe("FREE");
  expect(selectTodaysJourney(projection([]), { ...clock, zone: null })).toBeNull();
  expect(selectTodaysJourney(projection([]), { ...clock, zone: "+12:00" })).toBeNull();
  expect(() =>
    selectTodaysJourney(projection([]), { ...clock, zone: "not/a/zone" }),
  ).toThrow();
});
it("only keeps the covered night, excludes checkout and does not guess among multiple stays", () => {
  const rows = [row("stay", undefined, "P3"), row("checkout", undefined, "P3")];
  for (const item of rows) item.position = "BASE";
  const stays = [
    { id: "stay", start: "2026-10-16", end: "2026-10-18" },
    { id: "checkout", start: "2026-10-15", end: "2026-10-16" },
  ];
  expect(selectTodaysJourney(projection(rows, stays), clock)?.tonight?.itemRef).toBe(
    "stay",
  );
  stays[1].end = "2026-10-17";
  const result = selectTodaysJourney(projection(rows, stays), clock)!;
  expect(result.tonight).toBeNull();
  expect(result.multipleStays).toBe(true);
  expect(result.primary).toBeNull();
});
it("does not expose cancelled/skipped entries", () => {
  const hidden = row("cancelled");
  hidden.status = "cancelled";
  expect(selectTodaysJourney(projection([hidden]), clock)?.primary).toBeNull();
});
it("retains the next boundary of a multi-row item in original Day order", () => {
  const rows = [
    row("flight", "2026-10-16T00:00:00Z"),
    row("meal", "2026-10-16T02:00:00Z"),
    row("flight", "2026-10-16T03:00:00Z"),
  ];
  const result = selectTodaysJourney(projection(rows), clock)!;
  expect(result.primary?.itemRef).toBe("meal");
  expect(result.later.map((r) => r.itemRef)).toEqual(["flight"]);
});
it("Trip date is not the device/UTC calendar date", () => {
  const result = selectTodaysJourney(projection([]), {
    now: "2026-10-15T14:00:00Z",
    zone: "Pacific/Auckland",
  });
  expect(result?.date).toBe("2026-10-16");
});

it("unknown travel zone uses only an explicit planning day and preserves owning order without upcoming", () => {
  const floating = row("coffee");
  floating.displayTime = {
    localDate: "2026-10-16",
    localTime: "09:00:00",
    comparable: false,
  };
  const exact = row("flight", "2026-10-16T02:00:00Z");
  const result = selectTodaysJourney(projection([floating, exact]), {
    now: "2026-10-15T23:00:00Z",
    zone: null,
    planningDate: "2026-10-16",
  })!;
  expect(result).toMatchObject({ date: "2026-10-16", zone: null, primaryKind: "PLANS" });
  expect(result.primary).toBe(floating);
  expect(result.primary?.displayTime?.localTime).toBe("09:00:00");
  expect(result.later).toEqual([exact]);
  expect(() =>
    selectTodaysJourney(projection([]), {
      ...clock,
      zone: null,
      planningDate: "2026-02-30",
    }),
  ).toThrow();
});
it.each(["2026-04-05", "2026-09-27"])(
  "planning date %s survives DST boundaries without manufacturing an instant",
  (planningDate) => {
    const floating = row("floating");
    floating.rowKey.localDate = planningDate;
    floating.displayTime = {
      localDate: planningDate,
      localTime: "02:30:00",
      comparable: false,
    };
    const result = selectTodaysJourney(projection([floating]), {
      ...clock,
      zone: null,
      planningDate,
    });
    expect(result?.primaryKind).toBe("PLANS");
    expect(result?.primary?.displayTime).toEqual(floating.displayTime);
    expect(result?.date).toBe(planningDate);
  },
);
it("a cancelled Stay cannot be the date-coverage summary", () => {
  const stay = row("stay", undefined, "P3");
  stay.status = "cancelled";
  expect(
    selectTodaysJourney(
      projection([stay], [{ id: "stay", start: "2026-10-16", end: "2026-10-18" }]),
      { ...clock, zone: null, planningDate: "2026-10-16" },
    )?.tonight,
  ).toBeNull();
});

it("keeps a real checkout event on its day without retaining the checked-out stay", () => {
  const checkout = row("hotel", undefined, "P3");
  checkout.rowKey = {
    itemId: "hotel",
    projectionRole: "CHECKOUT",
    localDate: "2026-10-17",
  };
  const stays = [{ id: "hotel", start: "2026-10-16", end: "2026-10-17" }];
  const selected = selectTodaysJourney(projection([checkout], stays), {
    ...clock,
    zone: null,
    planningDate: "2026-10-17",
  })!;
  expect(selected.primary).toBe(checkout);
  expect(selected.primaryKind).toBe("TIME_NOT_SET");
  expect(selected.tonight).toBeNull();
  const afterCheckout = selectTodaysJourney(projection([checkout], stays), {
    ...clock,
    zone: null,
    planningDate: "2026-10-18",
  })!;
  expect(afterCheckout.primary).toBeNull();
  expect(afterCheckout.tonight).toBeNull();
});
it("unknown-zone plan selection keeps its explicit date instead of claiming clock-today", () => {
  const checkin = row("hotel", undefined, "P3");
  checkin.rowKey.projectionRole = "CHECKIN";
  const selected = selectTodaysJourney(
    projection([checkin], [{ id: "hotel", start: "2026-10-16", end: "2026-10-17" }]),
    { now: "2026-10-18T01:00:00Z", zone: null, planningDate: "2026-10-16" },
  )!;
  expect(selected.date).toBe("2026-10-16");
  expect(selected.primary).toBeNull();
  expect(selected.tonight).toBe(checkin);
  expect(selected.primaryKind).toBe("FREE");
});

it("keeps QA1206 in its full Day interval and leaves sparse NZ685 untimed", () => {
  const origin = row("QA1206", "2026-10-15T23:00:00Z", "P2");
  origin.rowKey.projectionRole = "ORIGIN";
  const arrival = row("QA1206", "2026-10-16T00:00:00Z", "P2");
  arrival.rowKey.projectionRole = "DESTINATION";
  const sparse = row("NZ685", undefined, "P2");
  const flight = {
    itemId: origin.itemRef,
    schedule: {
      origin: { time: { ...origin.displayTime, localTime: "12:00:00" } },
      destination: { time: { ...arrival.displayTime, localTime: "13:00:00" } },
    },
  } as TodayItem;
  const selected = selectTodaysJourneyRows(
    [origin, arrival, sparse],
    "2026-10-15T23:30:00Z",
    "2026-10-16",
    clock.zone,
    () => ({}),
    { items: [flight] },
  );
  expect(selected).toMatchObject({
    primary: origin,
    primaryKind: "NOW",
    later: [sparse],
    secondaryUntimed: ["NZ685"],
    earlierCount: 0,
    items: [flight],
  });
});

it("shows an earlier summary and tomorrow only after remaining plans are exhausted", () => {
  const earlier = row("earlier", "2026-10-16T00:00:00Z");
  const future = row("tomorrow", "2026-10-17T02:00:00Z");
  future.rowKey.localDate = "2026-10-17";
  const data = { items: [], tomorrow: () => [future] };
  const select = (rows: CoreDayRow[]) =>
    selectTodaysJourneyRows(rows, clock.now, "2026-10-16", clock.zone, () => ({}), data);
  expect(select([earlier])).toMatchObject({
    primary: null,
    earlierCount: 1,
    tomorrow: future,
  });
  expect(select([earlier, row("untimed")]).tomorrow).toBeUndefined();
  expect(
    select([earlier, row("later", "2026-10-16T03:00:00Z")]).tomorrow,
  ).toBeUndefined();
});

it("keeps real Stay coverage on a base-only day and excludes another member’s stay", () => {
  const stay = row("base", undefined, "P3");
  stay.position = "BASE";
  stay.rowKey.projectionRole = "TONIGHT";
  const other = row("other stay", undefined, "P3");
  other.rowKey.projectionRole = "CHECKIN";
  other.stayAppliesToActor = false;
  const select = (rows: CoreDayRow[]) =>
    selectTodaysJourneyRows(rows, clock.now, "2026-10-16", clock.zone, () => ({
      from: "2026-10-14",
      until: "2026-10-17",
    }));
  expect(select([stay])).toMatchObject({ empty: true, tonight: stay, primary: null });
  expect(select([stay, other])).toMatchObject({ tonight: stay, multipleStays: false });
});
