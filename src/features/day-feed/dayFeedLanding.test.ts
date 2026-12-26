import { describe, expect, it } from "vitest";
import { initialDayFeedShellDates, updateDayFeedShellDates } from "./dayFeedShellState";
import {
  dayLanding,
  dayPosition,
  dayVisit,
  targetAnchor,
  showTodayShortcut,
} from "./dayFeedLanding";

const dates = ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];
const view = { tripId: "a", generation: 1, date: dates[0], zone: "Pacific/Auckland" };
const visit = (date: string | null) =>
  dayVisit(view, date, { start: dates[1], end: dates[3] });
const past = visit("2027-01-02");
const active = visit(dates[2]);
const upcoming = visit(dates[0]);
const reading = {
  ...dayPosition(dates[1]),
  focus: "meal",
  offset: 320,
  anchor: { key: "meal", date: dates[1], within: 27 },
};

describe("Day Feed V1.3", () => {
  it("toggles Today within successive scroll frames without waiting for the scroll to end", () => {
    const on = { first: dates[1], last: dates[2] };
    const off = { first: dates[0], last: dates[1] };
    const start = updateDayFeedShellDates(initialDayFeedShellDates, on, 0, true);
    const away = updateDayFeedShellDates(start, off, 16, true);
    expect(showTodayShortcut(active, away.visible)).toBe(true);
    expect(updateDayFeedShellDates(away, { ...off }, 32, true)).toBe(away);
    const back = updateDayFeedShellDates(away, on, 48, true);
    expect(showTodayShortcut(active, back.visible)).toBe(false);
    expect(back.pending).toBeNull();
  });
  it.each([upcoming, past, active])(
    "preserves the exact position during $phase",
    (current) => {
      expect(dayLanding(current, dates, "continue", dates[0], reading, current)).toBe(
        reading,
      );
      expect(dayLanding(current, dates, "top", dates[1], reading, current)).toEqual(
        dayPosition(dates[0], true),
      );
      expect(dayLanding(current, dates, "date", dates[1], reading, current)).toEqual(
        dayPosition(dates[1]),
      );
    },
  );
  it.each([upcoming, past])(
    "reopens at a header, or the real introduction during $phase",
    (current) => {
      expect(dayLanding(current, dates, "continue", dates[0], reading)).toEqual(
        dayPosition(dates[1]),
      );
      expect(
        dayLanding(current, dates, "continue", dates[0], reading, {
          ...current,
          generation: 2,
        }),
      ).toEqual(dayPosition(dates[1]));
      expect(dayLanding(current, dates, "reset", dates[1], reading, current)).toEqual(
        dayPosition(dates[0], true),
      );
      expect(
        dayLanding(current, dates, "continue", dates[1], dayPosition(dates[0], true)),
      ).toEqual(dayPosition(dates[0], true));
      expect(dayLanding(current, dates.slice(2), "continue", dates[1], reading)).toEqual(
        dayPosition(dates[2], true),
      );
    },
  );
  it("uses the current travel day on active reentry and the top on the first past entry", () => {
    expect(
      dayLanding(active, dates, "continue", dates[0], reading, visit(dates[1])),
    ).toEqual(dayPosition(dates[2]));
    expect(dayLanding(active, dates, "reset", dates[0], reading, active)).toEqual(
      dayPosition(dates[2]),
    );
    expect(
      dayLanding(past, dates, "continue", dates[0], reading, active, "Active"),
    ).toEqual(dayPosition(dates[0], true));
  });
  it("uses inclusive trip bounds, independently of visible days and extra travel rows", () => {
    const before = { first: dates[0], last: dates[1] };
    expect(showTodayShortcut(active, before)).toBe(true);
    expect(showTodayShortcut(active, { ...before, last: dates[3] })).toBe(false);
    expect(showTodayShortcut(visit(dates[1]), { first: dates[2], last: dates[3] })).toBe(
      true,
    );
    expect(showTodayShortcut(visit(dates[3]), before)).toBe(true);
    for (const other of [upcoming, past, visit(null), dayVisit(view, dates[2], null)])
      expect(showTodayShortcut(other, before)).toBe(false);
  });
  it("chooses the earliest displayed imported item and the correct remaining occurrence", () => {
    const rows = dates.map((date, i) => ({
      date,
      key: date,
      value: i,
      sources: [
        { itemId: i === 1 ? "flight" : "stay", projectionRole: i === 3 ? "OUT" : "IN" },
      ],
    }));
    expect(targetAnchor(rows, { ids: ["flight", "stay"] })?.date).toBe(dates[0]);
    expect(targetAnchor(rows, { ids: ["stay"], date: dates[3], role: "OUT" })?.date).toBe(
      dates[3],
    );
    expect(targetAnchor(rows, { ids: ["missing"] })).toBeNull();
  });
});
