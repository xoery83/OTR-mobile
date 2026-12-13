import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { SettlementValuationSnapshot } from "@/domain/ledger/types";
import type { DisplayEstimate } from "./displayEstimate";
import { ExpenseFxDetails } from "./ExpenseFxDetails";

const state = vi.hoisted(() => ({
  cursor: 0,
  hooks: [] as unknown[],
  generation: 7,
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.hooks))
      state.hooks[index] = typeof initial === "function" ? initial() : initial;
    return [
      state.hooks[index],
      (value: unknown) => {
        state.hooks[index] = value;
      },
    ];
  },
  useRef: (current: unknown) => {
    const index = state.cursor++;
    return (state.hooks[index] ??= { current });
  },
  useEffect: () => {},
  useLayoutEffect: (effect: () => void) => effect(),
}));
vi.mock("react-native", () => ({
  ActivityIndicator: "spinner",
  Alert: {},
  Modal: "modal",
  Pressable: "pressable",
  ScrollView: "scroll",
  StyleSheet: { create: (value: unknown) => value },
  View: "view",
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "safe" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "icon" }));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: "header" }));
vi.mock("@/components/SheetScrollView", () => ({ SheetScrollView: "sheet-scroll" }));
vi.mock("@/ui/forms", () => ({ UiTextInput: "input" }));
vi.mock("@/ui/controls", () => ({ UiText: "text" }));
vi.mock("@/ui/locale", () => ({
  t: (key: string) => key,
  translate: (key: string) => key,
  getFormatLocale: () => "en-NZ",
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => state.generation }));
vi.mock("@/data/repositories/defaultLedgerExpenseRepository", () => ({
  getDefaultLedgerExpenseRepository: vi.fn(),
}));
vi.mock("@/data/operations/kickLedgerSync", () => ({
  kickLedgerOperationalSync: vi.fn(),
}));
vi.mock("./MoneyText", () => ({ MoneyText: "money" }));


type Row = ReactElement<{
  accessibilityLabel?: string;
  children?: ReactNode;
  onPress?(): void;
}>;

function rows(content: ReactNode): Row[] {
  if (!isValidElement(content)) return [];
  const row = content as Row;
  return [row, ...Children.toArray(row.props.children).flatMap(rows)];
}

const original = { minor: 359224, currency: "CNY", scale: 2 };
const settlement = { minor: 99715, currency: "NZD", scale: 2 };
const valuation: SettlementValuationSnapshot = {
  id: "valuation",
  policy: "MANUAL_AGREED",
  original,
  settlement,
  decimalRate: "0.2776",
  rateSnapshotId: null,
  paymentRecordId: null,
  reason: "Agreed",
};
const estimate: DisplayEstimate = {
  money: settlement,
  quoteId: null,
  exactDate: false,
  decimalRate: "0.2776",
};

function render(currentValuation: SettlementValuationSnapshot | null, currency = "NZD") {
  state.cursor = 0;
  return ExpenseFxDetails({
    expense: {
      id: "expense",
      journeyId: "trip",
      revision: 1,
      title: "Lodging",
      category: "stay",
      payerMemberId: "member",
      creatorMemberId: "member",
      description: null,
      original,
      participants: [],
      splits: [],
      settlementParticipation: "INCLUDED",
      serverId: "expense",
      serverRevision: 1,
      deletedAt: null,
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
      valuation: currentValuation,
      paymentRecords: [],
      syncStatus: "SYNCED",
      status: currentValuation ? "ACCEPTED" : "RATE_REQUIRED",
      economicDate: "2026-12-14",
      occurredAt: "2026-12-14T00:00:00.000Z",
    },
    generation: state.generation,
    currency,
    scale: 2,
    canChange: false,
    locked: false,
    blocked: false,
    estimate: currentValuation || currency === "CNY" ? null : estimate,
    onChanged: vi.fn(),
  });
}

beforeEach(() => {
  state.hooks = [];
  state.generation = 7;
});

it.each([valuation, null])(
  "opens rate provenance for a cross-currency amount without edit access (%j)",
  (value) => {
    const first = rows(render(value));
    const toggle = first.find((row) => row.props.accessibilityLabel === "ui.rateDetails");
    expect(toggle).toBeDefined();
    toggle?.props.onPress?.();
    const shown = rows(render(value));
    expect(shown.some((row) => row.type === "modal")).toBe(true);
    const labels = shown.map((row) => row.props.children);
    expect(labels).toContain("ui.exchangeRate");
    if (!value) expect(labels).toContain("ui.displayEstimateNotARecordedJourneyValue");
  },
);

it("omits rate details when the expense already uses the Journey currency", () => {
  expect(
    rows(render(null, "CNY")).some(
      (row) => row.props.accessibilityLabel === "ui.rateDetails",
    ),
  ).toBe(false);
});


it("does not show a previous account’s rate details after an account change", () => {
  rows(render(valuation)).find(row => row.props.accessibilityLabel === "ui.rateDetails")?.props.onPress?.();
  expect(rows(render(valuation)).some(row => row.type === "modal")).toBe(true);
  state.generation++;
  expect(rows(render(valuation)).some(row => row.type === "modal")).toBe(false);
});
