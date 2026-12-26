import { expect, it, vi } from "vitest";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { readDayCalendar, releaseDayCalendar, stageDayCalendar, subscribeDayCalendar, updateDayCalendarDates } from "./dayCalendarHandoff";

it("fences the calendar to its current owner, invocation and account generation", () => {
  const calendar = {
    visible: true,
    tripName: "QA Trip",
    summaries: [],
    copy: { unknownBounds: "", markers: { Plans: "", Stay: "", Transport: "" } },
    isCurrent: vi.fn(() => true),
    canSelect: vi.fn(() => true),
    onClose: vi.fn(),
    onSelect: vi.fn(),
  };
  const old = stageDayCalendar(calendar);
  const current = stageDayCalendar(calendar);
  releaseDayCalendar(old);
  expect(readDayCalendar(old)).toBeUndefined();
  expect(readDayCalendar(current)).toBe(calendar);
  calendar.isCurrent.mockReturnValue(false);
  expect(readDayCalendar(current)).toBeUndefined();
  calendar.isCurrent.mockReturnValue(true);
  advanceAccountGeneration();
  expect(readDayCalendar(current)).toBeUndefined();
  expect(calendar.onSelect).not.toHaveBeenCalled();
});


it("notifies only for changes to the active calendar and cannot restore dates after an account change", () => {
  const calendar = {
    visible: true,
    tripName: "QA Trip",
    dates: ["2027-02-03"],
    summaries: [],
    copy: { unknownBounds: "", markers: { Plans: "", Stay: "", Transport: "" } },
    isCurrent: () => true,
    canSelect: () => true,
    onClose: vi.fn(),
    onSelect: vi.fn(),
  };
  const previous = stageDayCalendar(calendar);
  const invocation = stageDayCalendar(calendar);
  const notify = vi.fn();
  const stop = subscribeDayCalendar(notify);
  try {
    const latest = {
      dates: ["2027-02-03", "2027-02-05"],
      summaries: [],
      visibleDates: { first: "2027-02-03", last: "2027-02-05" },
      today: "2027-02-04",
    };
    updateDayCalendarDates(previous, latest);
    updateDayCalendarDates(invocation, { dates: ["2027-02-03"], summaries: [] });
    expect(notify).not.toHaveBeenCalled();

    updateDayCalendarDates(invocation, latest);
    expect(readDayCalendar(invocation)).toMatchObject(latest);
    expect(notify).toHaveBeenCalledTimes(1);
    updateDayCalendarDates(invocation, {
      ...latest, dates: [...latest.dates], visibleDates: { ...latest.visibleDates },
    });
    expect(notify).toHaveBeenCalledTimes(1);

    advanceAccountGeneration();
    updateDayCalendarDates(invocation, latest);
    expect(readDayCalendar(invocation)).toBeUndefined();
    expect(notify).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    releaseDayCalendar(invocation);
  }
});
