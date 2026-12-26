import { z } from "zod";
import { validateCalendarDate } from "./dayReadModel";
import {
  destinationEvidence,
  solveDestinationAreas,
  type DestinationArea,
  type DestinationEvidence,
} from "./dayDestination";
import type { JourneySnapshotItem, SnapshotTripFacts } from "./journeySnapshot";

const dayMs = 86_400_000;
const ordinal = (date: string) =>
  Date.parse(`${validateCalendarDate(date)}T00:00:00Z`) / dayMs;
const isoDay = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
const group = {
  P1: "activity",
  P2: "flight",
  P3: "stay",
  P4: "car",
  P5: "transport",
  P6: "activity",
} as const;
export const recapFamilies = ["activity", "flight", "stay", "car", "transport"] as const;
const dateSchema = z.string().refine((value) => {
  try {
    return validateCalendarDate(value) === value;
  } catch {
    return false;
  }
});
const stageSchema = z
  .object({ start: dateSchema, end: dateSchema, name: z.string().min(1) })
  .refine(({ start, end }) => start <= end);
const placeSchema = z.string().min(1);
const countSchema = z.number().int().nonnegative();
export const recapFactsSchema = z
  .object({
    calendar: z
      .object({ start: dateSchema, end: dateSchema, days: countSchema.positive() })
      .nullable(),
    participantCount: countSchema.nullable(),
    counts: z.object({
      activity: countSchema,
      flight: countSchema,
      stay: countSchema,
      car: countSchema,
      transport: countSchema,
    }),
    itemCount: countSchema,
    footprint: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("none") }),
      z.object({ mode: z.literal("single"), name: placeSchema }),
      z.object({
        mode: z.literal("places"),
        names: z.array(placeSchema).min(2).max(3),
        total: countSchema.min(2),
      }),
      z.object({
        mode: z.literal("stages"),
        stages: z.array(stageSchema).min(1).max(4),
        total: countSchema.positive(),
        partial: z.boolean(),
        // Older snapshots compressed stages without retaining a distinct count.
        destinationCount: countSchema.min(2).optional(),
      }),
    ]),
  })
  .refine(
    (facts) =>
      Object.values(facts.counts).reduce((sum, n) => sum + n, 0) === facts.itemCount &&
      (!facts.calendar ||
        ordinal(facts.calendar.end) - ordinal(facts.calendar.start) + 1 ===
          facts.calendar.days),
  );
export type RecapFacts = z.infer<typeof recapFactsSchema>;
type Calendar = NonNullable<RecapFacts["calendar"]>;

export function recapCalendar(root: SnapshotTripFacts | null): Calendar | null {
  if (!root?.startDate || !root.endDate) return null;
  try {
    const days = ordinal(root.endDate) - ordinal(root.startDate) + 1;
    return days > 0 ? { start: root.startDate, end: root.endDate, days } : null;
  } catch {
    return null;
  }
}

export function eligibleRecapItems(
  items: readonly JourneySnapshotItem[],
  tripId: string,
) {
  // Apply the local override before testing visibility/status.
  return [...new Map(items.map((item) => [item.itemId, item])).values()].filter(
    (item) =>
      item.tripId === tripId &&
      Object.hasOwn(group, item.family) &&
      !item.hidden &&
      !["cancelled", "skipped", "draft", "candidate", "deleted"].includes(
        String(item.status),
      ),
  );
}

// Budget computation across macrotasks so the opt-in card stays interactive.
function timeSlice() {
  let deadline = performance.now() + 7;
  return () => {
    if (performance.now() < deadline) return;
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        deadline = performance.now() + 7;
        resolve();
      }, 0),
    );
  };
}

type Stage = { start: number; end: number; area: DestinationArea; to?: DestinationArea };
const noFootprint = { mode: "none" } as const;
function footprintLabels(places: Map<string, DestinationArea>) {
  const frequencies = new Map<string, number>();
  for (const { label } of places.values())
    frequencies.set(label, (frequencies.get(label) ?? 0) + 1);
  const labels = new Map<string, string>();
  const used = new Set<string>();
  for (const area of places.values()) {
    const name =
      frequencies.get(area.label) === 1
        ? area.label
        : [area.label, area.qualifier].filter(Boolean).join(", ");
    if (used.has(name)) return null;
    used.add(name);
    labels.set(area.identity, name);
  }
  return labels;
}

async function journeyFootprint(
  evidences: DestinationEvidence[],
  calendar: Calendar,
  yieldSlice: ReturnType<typeof timeSlice>,
): Promise<RecapFacts["footprint"]> {
  const start = ordinal(calendar.start),
    end = ordinal(calendar.end);
  type Change = {
    add: DestinationEvidence[];
    remove: DestinationEvidence[];
    arrivals: Map<string, DestinationArea>;
    departures: Map<string, DestinationArea>;
    endpointCount: number;
  };
  const changes = new Map<number, Change>();
  function change(day: number) {
    let current = changes.get(day);
    if (!current) {
      current = {
        add: [],
        remove: [],
        arrivals: new Map(),
        departures: new Map(),
        endpointCount: 0,
      };
      changes.set(day, current);
    }
    return current;
  }
  change(start);
  change(end + 1);
  for (const entry of evidences) {
    const a = ordinal(entry.start),
      b = ordinal(entry.end);
    const from = Math.max(start, a),
      through = Math.min(end, b);
    if (from <= through) {
      change(from).add.push(entry);
      change(through + 1).remove.push(entry);
      // Arrival and departure are single-day signals.
      if (entry.family === "P3" && entry.area && a < b) {
        if (a === from) {
          const arrival = change(from);
          arrival.arrivals.set(entry.area.identity, entry.area);
          arrival.endpointCount++;
          change(from + 1);
        }
        if (b === through) {
          const departure = change(through);
          departure.departures.set(entry.area.identity, entry.area);
          departure.endpointCount++;
        }
      }
    }
    const pause = yieldSlice();
    if (pause) await pause;
  }
  const points = [...changes.keys()].sort((a, b) => a - b);
  const activePlaces = new Map<string, DestinationArea>(),
    activeActivities = new Map<string, DestinationArea>();
  const activeStayCounts = new Map<string, number>(),
    activeActivityCounts = new Map<string, number>();
  let stays = 0,
    missingStays = 0;
  function apply(entry: DestinationEvidence, increment: 1 | -1) {
    const isStay = entry.family === "P3";
    if (isStay) stays += increment;
    if (!entry.area) {
      if (isStay) missingStays += increment;
      return;
    }
    const { identity } = entry.area;
    const counts = isStay ? activeStayCounts : activeActivityCounts;
    const areas = isStay ? activePlaces : activeActivities;
    const next = (counts.get(identity) ?? 0) + increment;
    if (next) {
      counts.set(identity, next);
      areas.set(identity, entry.area);
    } else {
      counts.delete(identity);
      areas.delete(identity);
    }
  }
  const places = new Map<string, DestinationArea>();
  const stages: Stage[] = [];
  let covered = 0,
    previous = start - 1,
    contiguous = true;
  function addStage(
    first: number,
    last: number,
    area: DestinationArea,
    to?: DestinationArea,
  ) {
    places.set(area.identity, area);
    if (to) places.set(to.identity, to);
    const tail = stages.at(-1);
    if (
      !to &&
      tail?.area.identity === area.identity &&
      !tail.to &&
      tail.end + 1 === first
    )
      tail.end = last;
    else stages.push({ start: first, end: last, area, to });
  }
  for (let index = 0; index + 1 < points.length; index++) {
    const day = points[index],
      last = points[index + 1] - 1;
    const { add, remove, arrivals, departures, endpointCount } = changes.get(day)!;
    for (const [entries, increment] of [
      [remove, -1],
      [add, 1],
    ] as const) {
      for (const entry of entries) {
        apply(entry, increment);
        const pause = yieldSlice();
        if (pause) await pause;
      }
    }
    const result = solveDestinationAreas({
      stays,
      missingStays,
      places: activePlaces,
      activities: activeActivities,
      arrivals,
      departures,
      endpointCount,
    });
    if (result.kind !== "unresolved") {
      if (covered && previous + 1 !== day) contiguous = false;
      covered += last - day + 1;
      previous = last;
      if (result.kind === "single") addStage(day, last, result.area);
      else {
        const tail = stages.at(-1);
        if (
          tail &&
          tail.end === day - 1 &&
          (tail.to ?? tail.area).identity === result.from.identity
        ) {
          addStage(day, last, result.to);
        } else {
          if (tail?.end === day - 1) contiguous = false;
          addStage(day, last, result.from, result.to);
        }
      }
    }
    const pause = yieldSlice();
    if (pause) await pause;
  }
  const names = footprintLabels(places);
  if (!names?.size) return noFootprint;
  if (names.size === 1) return { mode: "single", name: names.values().next().value! };
  if (!contiguous || 5 * covered < 3 * calendar.days)
    return { mode: "places", names: [...names.values()].slice(0, 3), total: names.size };
  const shown = stages.length <= 4 ? stages : [...stages.slice(0, 2), stages.at(-1)!];
  return {
    mode: "stages",
    partial: covered !== calendar.days,
    destinationCount: names.size,
    total: stages.length,
    stages: shown.map(({ start, end, area, to }) => ({
      start: isoDay(start),
      end: isoDay(end),
      name: [names.get(area.identity), ...(to ? [names.get(to.identity)] : [])].join(
        " → ",
      ),
    })),
  };
}

export async function generateJourneyRecap(
  root: SnapshotTripFacts,
  input: readonly JourneySnapshotItem[],
  participantCount: number | null,
): Promise<RecapFacts> {
  const yieldSlice = timeSlice();
  const calendar = recapCalendar(root);
  const items = eligibleRecapItems(input, root.id);
  const counts = { activity: 0, flight: 0, stay: 0, car: 0, transport: 0 };
  const evidence: DestinationEvidence[] = [];
  for (const item of items) {
    counts[group[item.family as keyof typeof group]]++;
    if (calendar) {
      const entry = destinationEvidence(item, root.id, "recap");
      if (entry) evidence.push(entry);
    }
    const pause = yieldSlice();
    if (pause) await pause;
  }
  return {
    calendar,
    participantCount,
    counts,
    itemCount: items.length,
    footprint: calendar
      ? await journeyFootprint(evidence, calendar, yieldSlice)
      : noFootprint,
  };
}
