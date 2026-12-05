export type TripHomeLifecycle = "Upcoming" | "Active" | "Past" | "Undated";
export type TripHomeWidgetSignal = Readonly<{
  priority: 0 | 1;
  at: number | null;
  expiresAt?: number;
}>;

const upcoming = ["preparation", "members", "imports", "ledger-finance"];
const defaultIds = {
  Upcoming: upcoming,
  Undated: upcoming,
  Active: ["todays-journey", "imports", "ledger-finance", "members"],
  Past: ["journey-snapshot", "ledger-finance", "imports", "members"],
} satisfies Record<TripHomeLifecycle, readonly string[]>;

type Widget = { id: string; signals?: readonly TripHomeWidgetSignal[] };

export function rankTripHomeWidgets<T extends Widget>(
  lifecycle: TripHomeLifecycle,
  widgets: readonly T[],
  now: number,
): T[] {
  const groups: { widget: T; at: number | null }[][] = [[], [], [], []];
  for (const [index, id] of defaultIds[lifecycle].entries()) {
    const widget = widgets.find(entry => entry.id === id);
    if (!widget) continue;
    const signals = widget.signals?.filter(({ priority, at, expiresAt }) =>
      (expiresAt === undefined || expiresAt > now) &&
      (at === null ? priority === 0 : Number.isFinite(at) && at <= now),
    ) ?? [];
    const urgent = signals.filter(signal => signal.priority === 0);
    const recent = signals.filter(signal => signal.priority === 1);
    const active = urgent.length ? urgent : recent;
    const times = active.flatMap(({ at }) => at === null ? [] : [at]);
    const priority = urgent.length ? 0 : recent.length ? 1 : index === 0 ? 2 : 3;
    groups[priority].push({ widget, at: times.length ? Math.max(...times) : null });
  }
  return groups.flatMap(group => {
    if (group.every(entry => entry.at !== null)) group.sort((a, b) => b.at! - a.at!);
    return group.map(({ widget }) => widget);
  });
}

export function reconcileTripHomeWidgets(
  previous: readonly string[],
  selected: string | null,
  qualified: readonly string[],
) {
  const current = new Set(qualified);
  const order = [...previous.filter(id => current.has(id)), ...qualified.filter(id => !previous.includes(id))];
  const next = selected && current.has(selected) ? selected
    : previous.slice(selected ? previous.indexOf(selected) + 1 : 0).find(id => current.has(id)) ?? order[0] ?? null;
  return { order, selected: next };
}
