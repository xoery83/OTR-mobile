import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import type { DayFeedCalendarProps } from "./DayFeedCalendarSheet";

export const hostedDayCalendarEnabled: boolean = true;

type Invocation = DayFeedCalendarProps & { isCurrent(): boolean; canSelect(date: string): boolean };

type CalendarDates = Pick<DayFeedCalendarProps,
  "tripStart" | "tripEnd" | "rangeLabel" | "selectedDate" | "visibleDates" | "today" | "dates" | "summaries">;

let sequence = 0;
let pending: { id: string; generation: number; calendar: Invocation } | undefined;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
subscribeAccountGeneration(() => {
  pending = undefined;
  notify();
});

export function subscribeDayCalendar(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function stageDayCalendar(calendar: Invocation) {
  const id = String(++sequence);
  pending = { id, generation: getAccountGeneration(), calendar };
  notify();
  return id;
}

export function readDayCalendar(id: string | undefined) {
  return pending?.id === id && pending?.generation === getAccountGeneration() && pending.calendar.isCurrent()
    ? pending.calendar : undefined;
}

export function updateDayCalendarDates(
  id: string | undefined,
  { tripStart, tripEnd, rangeLabel, selectedDate, visibleDates, today, dates, summaries }: CalendarDates,
) {
  if (!pending || pending.id !== id) return;
  const calendar = readDayCalendar(id);
  if (!calendar) return;
  if (calendar.tripStart === tripStart && calendar.tripEnd === tripEnd &&
      calendar.rangeLabel === rangeLabel && calendar.selectedDate === selectedDate &&
      calendar.visibleDates?.first === visibleDates?.first &&
      calendar.visibleDates?.last === visibleDates?.last && calendar.today === today &&
      (calendar.dates === dates || JSON.stringify(calendar.dates) === JSON.stringify(dates)) &&
      (calendar.summaries === summaries || JSON.stringify(calendar.summaries) === JSON.stringify(summaries))) return;
  pending.calendar = { ...calendar, tripStart, tripEnd, rangeLabel, selectedDate, visibleDates, today, dates, summaries };
  notify();
}

export function releaseDayCalendar(id: string | undefined) {
  if (pending && pending.id === id) {
    pending = undefined;
    notify();
  }
}
