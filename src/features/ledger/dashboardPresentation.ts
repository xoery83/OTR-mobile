import { t } from "@/ui/locale";
import type { LedgerJourneyContext } from "@/domain/ledger/journeyContext";
import type { ReportingBucket, ReportingScope } from "@/domain/ledger/reporting";

import { formatLedgerMoney } from "./format";

export type JourneyPickerItem = LedgerJourneyContext & {
  hasActor: boolean;
  memberCount: number;
};

type JourneyPickerGroup = "Active" | "Upcoming" | "Past" | "Undated";

export type JourneyPickerSection = {
  data: (JourneyPickerItem & { status: Uppercase<JourneyPickerGroup> })[];
  title: JourneyPickerGroup;
};

export function spendingMembers(
  members: { id: string; label: string }[],
  spending: ReportingBucket[],
) {
  const totals = new Map(spending.map((bucket) => [bucket.key, bucket.totalMinor]));
  return [...members].sort(
    (a, b) =>
      (totals.get(b.id) ?? 0) - (totals.get(a.id) ?? 0) || a.label.localeCompare(b.label),
  );
}

export function shortMemberName(label: string) {
  return label.trim().split(/\s+/)[0] || "Traveller";
}

export function spendingMemberTabs(
  members: { id: string; label: string }[],
  spending: ReportingBucket[],
  groupLabel: string,
  memberFallbackLabel: string,
) {
  const group = { id: "", label: groupLabel, visibleLabel: groupLabel, expanded: false };
  const sorted = spendingMembers(members, spending).map(({ id, label }) => {
    const displayLabel = label.trim() ? label : memberFallbackLabel;
    return { id, label: displayLabel, shortLabel: shortMemberName(displayLabel) };
  });
  const counts = new Map([[groupLabel.toLocaleLowerCase(), 1]]);
  for (const { shortLabel } of sorted) {
    const key = shortLabel.toLocaleLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [
    group,
    ...sorted.map(({ id, label, shortLabel }) => {
      const expanded = (counts.get(shortLabel.toLocaleLowerCase()) ?? 0) > 1;
      return { id, label, visibleLabel: expanded ? label : shortLabel, expanded };
    }),
  ];
}

export function isLedgerModeNavHidden(scrollY: number, modeNavBottom: number) {
  return modeNavBottom > 0 && scrollY >= modeNavBottom;
}

export function journeyLifecycleLabel(
  journey: Pick<LedgerJourneyContext, "startDate" | "endDate">,
  today: string,
) {
  const start = journey.startDate?.slice(0, 10) ?? null;
  const end = journey.endDate?.slice(0, 10) ?? null;
  if (start && start > today) return "Upcoming";
  if (end && end < today) return "Past";
  if (start && end && start <= today && today <= end) return "Active";
  return null;
}

const developmentJourneyPattern =
  /\b(test|fixture|synthetic|simulator|acceptance|compatibility|blocker|smoke|prototype|legacy|replay)\b|^stage\s*\d/i;

export function journeyPickerSections(
  journeys: JourneyPickerItem[],
  today: string,
  selectedJourneyId: string | null,
  query = "",
  includeDevelopment = false,
): JourneyPickerSection[] {
  const needle = query.trim().toLocaleLowerCase();
  const groups: Record<JourneyPickerSection["title"], JourneyPickerSection["data"]> = {
    Active: [],
    Upcoming: [],
    Past: [],
    Undated: [],
  };
  for (const journey of journeys) {
    if (
      !journey.hasActor ||
      journey.memberCount < 1 ||
      (!includeDevelopment && developmentJourneyPattern.test(journey.title)) ||
      (needle && !journey.title.toLocaleLowerCase().includes(needle))
    )
      continue;
    const lifecycle = journeyLifecycleLabel(journey, today) ?? "Undated";
    const status = lifecycle.toUpperCase() as Uppercase<JourneyPickerGroup>;
    groups[lifecycle].push({ ...journey, status });
  }
  groups.Active.sort(
    (left, right) =>
      Number(right.journeyId === selectedJourneyId) -
        Number(left.journeyId === selectedJourneyId) ||
      (left.endDate ?? "9999").localeCompare(right.endDate ?? "9999") ||
      left.title.localeCompare(right.title),
  );
  groups.Upcoming.sort(
    (left, right) =>
      (left.startDate ?? "9999").localeCompare(right.startDate ?? "9999") ||
      left.title.localeCompare(right.title),
  );
  groups.Past.sort(
    (left, right) =>
      (right.endDate ?? "").localeCompare(left.endDate ?? "") ||
      left.title.localeCompare(right.title),
  );
  groups.Undated.sort((left, right) => left.title.localeCompare(right.title));
  return (["Active", "Upcoming", "Past", "Undated"] as const)
    .filter((title) => groups[title].length)
    .map((title) => ({ title, data: groups[title] }));
}

export function settlementPositionLabel(minor: number) {
  if (minor < 0) return t("settlement.youOwe");
  if (minor > 0) return t("settlement.youAreOwed");
  return t("settlement.allSettled");
}

export function spendingPercentage(part: number, total: number) {
  return total > 0 ? Math.max(0, Math.min(100, Math.round((part / total) * 100))) : 0;
}

export function expenseAmountPresentation(
  expense: {
    componentMinor: number | null;
    originalCurrency: string;
    originalComponentMinor: number | null;
    originalMinor: number;
    originalScale: number;
    participantCount: number;
    settlementCurrency: string;
    settlementMinor: number | null;
    settlementParticipation: "INCLUDED" | "EXCLUDED";
    settlementScale: number;
  },
  scope: ReportingScope,
  estimateMinor: number | null = null,
) {
  const settlement =
    expense.settlementMinor === null
      ? null
      : formatLedgerMoney(
          expense.settlementMinor,
          expense.settlementCurrency,
          expense.settlementScale,
        );
  const primaryMinor =
    scope === "MINE" ? expense.componentMinor : expense.settlementMinor;
  const originalMinor =
    scope === "MINE" ? expense.originalComponentMinor : expense.originalMinor;
  return {
    primary:
      primaryMinor === null
        ? estimateMinor === null
          ? "—"
          : `${t("ledger.estimatePrefix")}${formatLedgerMoney(estimateMinor, expense.settlementCurrency, expense.settlementScale)}`
        : formatLedgerMoney(
            primaryMinor,
            expense.settlementCurrency,
            expense.settlementScale,
          ),
    total:
      scope === "MINE" && settlement && expense.componentMinor !== expense.settlementMinor
        ? t("ledger.totalAmount", { amount: settlement })
        : null,
    original:
      expense.originalCurrency === expense.settlementCurrency
        ? null
        : originalMinor === null
          ? "—"
          : formatLedgerMoney(
              originalMinor,
              expense.originalCurrency,
              expense.originalScale,
            ),
    splitLabel:
      expense.settlementParticipation === "INCLUDED" && expense.participantCount > 1
        ? t("ledger.split")
        : null,
  };
}
