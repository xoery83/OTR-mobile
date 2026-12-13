import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import {
  getAccountGeneration,
  advanceAccountGeneration,
} from "@/data/auth/accountGeneration";
import type { TripHomeLedgerSnapshot } from "@/data/repositories/tripHomeLedgerRepository";
import {
  rememberSettlementProjection,
  clearSharedSettlementProjection,
  type SettlementSummaryProjection,
} from "./settlementSummaryProjection";
import {
  financeDataForHome,
  TripHomeFinanceWidget,
  useTripHomeFinanceWidget,
} from "./TripHomeFinanceWidget";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
const state = vi.hoisted(() => ({
  buttons: [] as { label: string; variant: string; size: string; icon: { props: { name: string } }; onPress(): void }[],
  pairedColumns: [] as number[],
  fontScale: 1,
  rows: [] as { onPress(): void; accessibilityRole: string }[],
  money: [] as any[],
  push: vi.fn(),
  values: [] as any[],
  cursor: 0,
  focus: [] as (() => () => void)[],
  read: vi.fn(),
  reader: vi.fn(),
  settlementReader: vi.fn(),
  estimate: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: any) => {
    const at = state.cursor++;
    if (!(at in state.values)) state.values[at] = initial;
    return [
      state.values[at],
      (value: any) => {
        state.values[at] = value;
      },
    ];
  },
  useMemo: (fn: () => unknown) => {
    const at = state.cursor++;
    return state.values[at] ?? (state.values[at] = fn());
  },
  useCallback: (fn: any) => fn,
  useEffect: () => {},
  useSyncExternalStore: (_subscribe: any, read: () => number) => read(),
}));
vi.mock("react-native", () => ({
  View: (p: any) => {
    if (p.children?.props?.size === "compact") state.pairedColumns.push(p.style?.flex ?? 0);
    return createElement("div", null, p.children);
  },
  Pressable: (p: any) => {
    state.rows.push(p);
    return createElement("button", null, p.children);
  },
  StyleSheet: { create: (s: any) => s },
  useWindowDimensions: () => ({ fontScale: state.fontScale }),
}));
vi.mock("expo-router", () => ({
  router: { push: state.push },
  useFocusEffect: (fn: () => () => void) => state.focus.push(fn),
}));
vi.mock("@/data/repositories/defaultLedgerSettlementRepository", () => ({
  getDefaultLedgerSettlementRepository: () => state.settlementReader(),
}));
vi.mock("./loadEstimatedSettlement", () => ({ loadEstimatedSettlement: state.estimate }));
vi.mock("@/data/repositories/tripHomeLedgerRepository", () => ({
  readTripHomeLedgerRepository: () => state.reader(),
}));
vi.mock("@/data/sync/ledgerOperationalSync", () => ({
  subscribeLedgerOperationalSyncCompletion: vi.fn(),
}));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => createElement("span", null, p.children),
  UiButton: (p: any) => {
    state.buttons.push(p);
    return createElement("button", null, p.label);
  },
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "span" }));
vi.mock("@/ui/locale", () => ({
  t: (key: string, args: Record<string, unknown> | undefined) =>
    key + (args ? ":" + Object.values(args).join(":") : ""),
  formatUiDate: (date: Date) => date.toISOString().slice(0, 10),
  formatUiPercent: (value: number) => `${value * 100}%`,
  formatUiNumber: (value: number) => String(value),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/domainLabels", () => ({ categoryLabel: (category: string) => category }));
vi.mock("./MoneyText", () => ({
  MoneyText: (p: any) => {
    state.money.push(p);
    return createElement(
      "span",
      null,
      p.minor === null ? p.placeholder : String(p.minor),
    );
  },
}));
function snapshot(expenseCount = 1): TripHomeLedgerSnapshot {
  const aggregate = {
    totalMinor: 2000,
    expenseCount,
    includedExpenseIds: ["a"],
    unresolvedRateCount: 0,
    openConflictCount: 0,
  };
  return {
    context: { tripId: "trip", accountId: "actor", generation: getAccountGeneration() },
    journey: {
      journeyId: "trip",
      title: "Trip",
      startDate: null,
      endDate: null,
      settlementCurrency: "NZD",
      settlementScale: 2,
      hasActor: true,
      memberCount: 2,
    },
    memberId: "mine",
    group: aggregate,
    mine: { ...aggregate, totalMinor: 800 },
    expenseCount,
    categories: expenseCount ? [{ category: "food", count: expenseCount, totalMinor: 2000 }] : [],
    recent: expenseCount
      ? [
          {
            id: "a",
            title: "Dinner",
            category: "food",
            occurredAt: "2026-10-10",
            economicDate: "2026-10-09",
            updatedAt: "2026-10-12",
            createdAt: "2026-10-11",
            payerMemberId: "payer",
            originalMinor: 1000,
            originalCurrency: "EUR",
            originalScale: 2,
            totalMinor: 2000,
            personalMinor: 800,
            businessStatus: "ACCEPTED",
            hasOpenConflict: false,
            splits: [],
          },
        ]
      : [],
  };
}
const settlement: SettlementSummaryProjection = {
  projectionId: "projection",
  freshness: "CURRENT",
  sourceAsOf: "2026-10-14",
  sourceFingerprintPolicy: "SETTLEMENT_SOURCE_V1",
  sourceFingerprint: "known",
  balanceMinor: -1200,
  paidMinor: 0,
  shareMinor: 1200,
  currency: "NZD",
  scale: 2,
  confirmedSettlement: null,
  confirmationDiff: [],
};
beforeEach(() => {
  clearSharedSettlementProjection("trip");
  state.values = [];
  state.cursor = 0;
  state.focus = [];
  state.buttons = [];
  state.pairedColumns = [];
  state.fontScale = 1;
  state.rows = [];
  state.money = [];
  state.push.mockReset();
  state.read.mockReset();
  state.reader.mockReset();
  state.reader.mockResolvedValue({ read: state.read });
});
function render(data: TripHomeLedgerSnapshot, lifecycle: "Upcoming" | "Active" | "Past") {
  const qualified = financeDataForHome(data, lifecycle);
  return qualified
    ? renderToStaticMarkup(
        createElement(TripHomeFinanceWidget, { data: qualified, lifecycle }),
      )
    : "";
}
it("omits NoData, keeps all-incomplete unavailable instead of zero, and preserves original recent currency", () => {
  expect(financeDataForHome(snapshot(0), "Active")).toBeNull();
  const data = snapshot();
  data.group.expenseCount = 0;
  data.mine.expenseCount = 0;
  data.group.unresolvedRateCount = 1;
  data.categories[0].totalMinor = null;
  const html = render(data, "Upcoming");
  expect(state.money).toHaveLength(1);
  expect(state.money[0]).toMatchObject({ currency: "EUR", minor: 1000 });
  expect(html).toContain("ui.spendingTotalUnavailable");
  expect(html).toContain("search.expenseCountOne:1");
  expect(html).toContain("ui.waitingForConfirmedJourneyCurrencyValue");
  expect(html).toContain("analysis.excludedDescription:1");
  expect(html).not.toContain("Add Expense");
  expect(html).not.toContain("ledger.spending");
});
it("uses only current actor/Journey/generation cached Settlement in Past, no history, recent list or settled assertion", () => {
  const data = snapshot(0);
  rememberSettlementProjection("trip", "other-member", false, settlement, null);
  expect(financeDataForHome(data, "Past")).toBeNull();
  rememberSettlementProjection("other-trip", "mine", false, settlement, null);
  expect(financeDataForHome(data, "Past")).toBeNull();
  rememberSettlementProjection("trip", "mine", false, settlement, null);
  const qualified = financeDataForHome(data, "Past")!;
  expect(qualified.settlement).toMatchObject({ freshness: "SAVED", balanceMinor: -1200 });
  const html = render(data, "Past");
  expect(html).toContain("settlement.youOwe");
  expect(html).toContain("ledger.savedCalculation");
  expect(html).not.toContain("ledger.recentExpenses");
  expect(html).not.toContain("settlement.allSettled");
  advanceAccountGeneration();
  expect(financeDataForHome(data, "Past")).toBeNull();
});
it("renders category subtotal in Journey currency and recent expenses in their original currency", () => {
  const html = render(snapshot(), "Active");
  expect(html).toContain("Dinner");
  expect(html).toContain("food");
  expect(html).toContain("tripHome.finance.expenseCount:search.expenseCountOne:1");
  expect(html).toContain("tripHome.finance.recentMetadata:food:2026-10-09");
  expect(html).toContain("100%");
  expect(html.indexOf("ui.mySpending")).toBeLessThan(html.indexOf("ui.groupSpending"));
  expect(state.money.map(({ minor, currency }) => [minor, currency])).toEqual([
    [800, "NZD"],
    [2000, "NZD"],
    [2000, "NZD"],
    [1000, "EUR"],
  ]);
  expect(state.rows[0].accessibilityRole).toBe("button");
});
it("opens real scoped Spending, Settlement, Analysis and expense detail; stale account callbacks cannot navigate", () => {
  render(snapshot(), "Active");
  expect(state.pairedColumns).toEqual([1, 1]);
  expect(state.buttons.filter(({ variant }) => variant !== "text").map(({ size, variant, icon }) => [size, variant, icon.props.name])).toEqual([
    ["compact", "primary", "list.bullet.rectangle"],
    ["compact", "outline", "chart.bar"],
  ]);
  const openAll = state.buttons.find((b) => b.label === "tripHome.finance.all")!.onPress;
  openAll();
  expect(state.push).toHaveBeenLastCalledWith({
    pathname: "/expenses/journey/[journeyId]",
    params: { journeyId: "trip" },
  });
  const expenseOpen = state.rows[0].onPress;
  expenseOpen();
  expect(state.push).toHaveBeenLastCalledWith({
    pathname: "/trip-expense/[id]",
    params: { id: "a" },
  });
  state.buttons.find((b) => b.label === "tripHome.finance.openSpending")!.onPress();
  expect(state.push).toHaveBeenLastCalledWith({
    pathname: "/expenses/journey/[journeyId]",
    params: { journeyId: "trip" },
  });
  state.buttons.find((b) => b.label === "ledger.seeAnalysis")!.onPress();
  expect(state.push).toHaveBeenLastCalledWith({
    pathname: "/expenses/analysis",
    params: { journeyId: "trip", memberId: "mine", scope: "MINE" },
  });
  state.buttons = [];
  state.pairedColumns = [];
  render(snapshot(), "Past");
  expect(state.pairedColumns).toEqual([0, 0, 0]);
  const open = state.buttons.find((b) => b.label === "ledger.settlement")!.onPress;
  open();
  expect(state.push).toHaveBeenLastCalledWith({
    pathname: "/expenses/settlement",
    params: { journeyId: "trip", journeyTitle: "Trip" },
  });
  state.push.mockClear();
  advanceAccountGeneration();
  open();
  expenseOpen();
  expect(state.push).not.toHaveBeenCalled();
});
it("stacks both widget actions when accessibility text grows", () => {
  state.fontScale = 2;
  render(snapshot(), "Active");
  expect(state.pairedColumns).toEqual([0, 0]);
});
function HookHarness({
  tripId,
  lifecycle,
}: {
  tripId: string | null;
  lifecycle: "Active" | "Past" | null;
}) {
  const widget = useTripHomeFinanceWidget(tripId, lifecycle);
  return widget ? createElement("output", { "data-urgent": Boolean(widget.signals?.length) }, widget.id) : null;
}
function hook(tripId: string | null, lifecycle: "Active" | "Past" | null) {
  state.cursor = 0;
  return renderToStaticMarkup(createElement(HookHarness, { tripId, lifecycle }));
}
async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}
it("actual runtime hook reads its repository and qualifies only current selected Trip, rejecting late reads and account changes", async () => {
  let resolve!: (value: TripHomeLedgerSnapshot) => void;
  state.read.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  expect(hook("trip", "Active")).toBe("");
  const cancel = state.focus.pop()!();
  await flush();
  expect(state.read).toHaveBeenCalledWith("trip");
  const data = snapshot();
  resolve(data);
  await flush();
  expect(hook("trip", "Active")).toContain("ledger-finance");
  expect(hook("other-trip", "Active")).toBe("");
  expect(hook(null, null)).toBe("");
  advanceAccountGeneration();
  expect(hook("trip", "Active")).toBe("");
  cancel();
});
it("does not publish a superseded asynchronous response after focus cleanup", async () => {
  let resolve!: (value: TripHomeLedgerSnapshot) => void;
  state.read.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  hook("trip", "Active");
  const cancel = state.focus.pop()!();
  await flush();
  const data = snapshot();
  cancel();
  resolve(data);
  await flush();
  expect(hook("trip", "Active")).toBe("");
});

it("renders an owning known zero only when accepted valued entries exist", () => {
  const data = snapshot();
  data.mine.totalMinor = 0;
  const html = render(data, "Active");
  expect(state.money.slice(0, 2).map((item) => item.minor)).toEqual([0, 2000]);
  expect(html).not.toContain("ui.spendingTotalUnavailable");
});

it("keeps Group/My totals without repeated included/overall expense counts", () => {
  const html = render(snapshot(), "Active");
  expect(html).toContain("ui.groupSpending");
  expect(html).toContain("ui.mySpending");
  expect(html).not.toContain("analysis.includedCount");
  expect(
    state.buttons.find((button) => button.label === "ledger.seeAnalysis"),
  ).toBeDefined();
});


it.each([
  { authorized: true, pending: false, digest: "same", urgent: true },
  { authorized: false, pending: false, digest: "same", urgent: false },
  { authorized: true, pending: true, digest: "same", urgent: false },
  { authorized: true, pending: false, digest: "changed", urgent: false },
])("checks local Settlement authority and source before promotion ($authorized/$pending/$digest)", async ({ authorized, pending, digest, urgent }) => {
  const data = snapshot();
  const when = "2026-12-04T00:00:00Z";
  rememberSettlementProjection("trip", data.memberId, true, {
    projectionId: "home-ready", freshness: "CURRENT", balanceMinor: -1000,
    currency: "NZD", scale: 2, sourceAsOf: when, sourceFingerprintPolicy: "SETTLEMENT_SOURCE_V1",
    sourceFingerprint: "same", paidMinor: 0, shareMinor: 1000, confirmedSettlement: null, confirmationDiff: [],
  }, {
    state: "PREVIEW_READY", confirmedSettlement: null,
    transfers: [{}], sourceAsOf: when, sourceFingerprint: "same",
  } as unknown as NonNullable<Parameters<typeof rememberSettlementProjection>[4]>);
  state.read.mockResolvedValueOnce(data);
  state.settlementReader.mockResolvedValue({
    getActorMemberId: async () => data.memberId,
    isOrganizer: async () => true,
    canFinalize: async () => authorized,
    hasPendingFinancialOperations: async () => pending,
    listFinalized: async () => [],
  });
  state.estimate.mockResolvedValue({ canonicalSourceFingerprint: digest });
  hook("trip", "Past");
  const cleanup = state.focus.pop()!();
  await vi.waitFor(() => expect(hook("trip", "Past")).toContain(`data-urgent="${urgent}"`));
  cleanup();
});
