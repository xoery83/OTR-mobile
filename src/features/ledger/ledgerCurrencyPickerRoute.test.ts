import { beforeEach, expect, it, vi } from "vitest";
import LedgerCurrencyPickerRoute from "../../../app/ledger-currency-picker";
import type { LedgerCurrencyChoice } from "./ledgerCurrencySheet";

const state = vi.hoisted(() => ({
  choice: undefined as LedgerCurrencyChoice | undefined,
  exit: undefined as (() => void) | undefined,
  layoutCleanup: undefined as (() => void) | undefined,
  exitPending: false,
  presentation: undefined as string | undefined,
}));

vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useEffect: () => {},
  useLayoutEffect: (effect: () => () => void) => { state.layoutCleanup = effect(); },
  useState: (initial: () => Date) => [initial(), () => {}],
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("expo-router", () => ({ useLocalSearchParams: () => ({ invocation: "selection", presentation: state.presentation }) }));
vi.mock("expo-router/react-navigation", () => ({ usePreventRemove: () => {} }));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => {} },
  StyleSheet: { create: (value: unknown) => value },
  View: "view",
}));
vi.mock("@/components/SheetHost", () => ({
  useSheetMotion: () => ({
    isExitPending: () => state.exitPending,
    exitPending: state.exitPending,
    requestCloseWithAction: (continuation: () => void) => { state.exit = continuation; },
  }),
}));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "panel" }));
vi.mock("@/features/ledger/ConfirmExpenseDateScreen", () => ({ HostedConfirmExpenseDate: "confirm-date" }));
vi.mock("@/features/ledger/CurrencyPicker", () => ({ CurrencyPicker: "currency-picker" }));
vi.mock("@/features/ledger/ExpenseSharingSheet", () => ({ ExpenseSharingSheet: "expense-sharing" }));
vi.mock("@/features/ledger/ExpenseCategoryPicker", () => ({ ExpenseCategoryPicker: "expense-category-picker" }));
vi.mock("@/features/ledger/ledgerCurrencySheet", () => ({
  subscribeLedgerCurrencySheet: vi.fn(),
  readLedgerCurrencySheet: (id: string) => id === "selection" ? state.choice : undefined,
  completeLedgerCurrencySheet: (id: string, choice: LedgerCurrencyChoice, apply: () => void) => {
    if (id !== "selection" || state.choice !== choice) return;
    state.choice = undefined;
    apply();
  },
  releaseLedgerCurrencySheet: (id: string) => { if (id === "selection") state.choice = undefined; },
}));
vi.mock("@/ui/controls", () => ({ UiEmptyMessage: "empty" }));
vi.mock("@/ui/forms", () => ({ UiChoiceChip: "currency-option", UiDatePicker: "date-picker" }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));

beforeEach(() => {
  state.choice = undefined;
  state.exit = undefined;
  state.layoutCleanup = undefined;
  state.exitPending = false;
  state.presentation = undefined;
});

it("applies the date once through its own completed exit", () => {
  const choose = vi.fn();
  const initial = new Date(2026, 10, 24, 12);
  state.choice = { kind: "date", titleKey: "ui.referenceDate2", initial, choose };
  const route = LedgerCurrencyPickerRoute();
  route.props.action.onPress();
  expect(choose).not.toHaveBeenCalled();
  expect(state.exit).toBeDefined();
  state.exit?.();
  state.exit?.();
  expect(choose).toHaveBeenCalledExactlyOnceWith(initial);
});

it("does not use a currency selection after cancellation or when the owner has changed", () => {
  const choose = vi.fn();
  state.choice = { kind: "currency", titleKey: "ui.fromCurrency", selected: "NZD", suggestions: [], choose };
  const route = LedgerCurrencyPickerRoute();
  route.props.children.props.onSelect("USD");
  expect(state.exit).toBeDefined();
  const interrupted = state.exit;
  state.choice = undefined;
  interrupted?.();
  expect(choose).not.toHaveBeenCalled();
});

it("offers the report's exact options and changes display currency after its own close", () => {
  const choose = vi.fn();
  let currentOptions = ["NZD", "USD"];
  state.choice = {
    kind: "display", titleKey: "ui.displayCurrency", selected: "NZD", choose,
    readOptions: () => currentOptions, subscribeOptions: () => () => {},
  };
  const route = LedgerCurrencyPickerRoute();
  const options = route.type(route.props).props.children.props.children;
  expect(options.map((option: { props: object }) => option.props)).toEqual([
    expect.objectContaining({ label: "NZD", selected: true }),
    expect.objectContaining({ label: "USD", selected: false }),
  ]);
  currentOptions = ["NZD"];
  options[1].props.onPress();
  expect(state.exit).toBeUndefined();
  expect(route.type(route.props).props.children.props.children).toHaveLength(1);
  currentOptions = ["NZD", "USD"];
  options[1].props.onPress();
  expect(choose).not.toHaveBeenCalled();
  state.exit?.();
  expect(choose).toHaveBeenCalledExactlyOnceWith("USD");
});

it("ignores a currency row tap while a Close is already pending", () => {
  const choose = vi.fn();
  state.choice = {
    kind: "currency",
    titleKey: "ui.fromCurrency",
    selected: "NZD",
    suggestions: [],
    choose,
  };
  const route = LedgerCurrencyPickerRoute();
  state.exitPending = true;
  route.props.children.props.onSelect("AFN");
  expect(state.exit).toBeUndefined();
  expect(choose).not.toHaveBeenCalled();
});

it("applies an expense category only when its own dismissal completes", () => {
  const choose = vi.fn();
  state.choice = { kind: "category", titleKey: "ui.category", selected: "other", choose };
  const route = LedgerCurrencyPickerRoute();
  route.props.children.props.onSelect("food");
  expect(choose).not.toHaveBeenCalled();
  state.exit?.();
  state.exit?.();
  expect(choose).toHaveBeenCalledExactlyOnceWith("food");
});


it("applies staged expense sharing only after the same Sheet closes", () => {
  const onApply = vi.fn();
  const initial = {
    payerId: "me", participantIds: ["me"], splitMode: "EQUAL_PERSON" as const,
    exact: {}, percentages: {}, settlementParticipation: "INCLUDED" as const,
  };
  const staged = { ...initial, payerId: "partner" };
  state.choice = { kind: "sharing", titleKey: "ui.sharing", initial, onApply, members: [],
    eligiblePayerIds: ["me", "partner"], eligibleParticipantIds: ["me"],
    actorId: "me", minor: 100, currency: "NZD" };
  const route = LedgerCurrencyPickerRoute();
  expect(route.props.eligiblePayerIds).toEqual(["me", "partner"]);
  expect(route.props.eligibleParticipantIds).toEqual(["me"]);
  route.props.onApply(staged);
  expect(onApply).not.toHaveBeenCalled();
  state.exit?.();
  state.exit?.();
  expect(onApply).toHaveBeenCalledExactlyOnceWith(staged);
});

it("hands date confirmation the exact expense and retires it during an exit or owner replacement", () => {
  const choice = {
    kind: "confirm-date" as const,
    titleKey: "ui.transactionDate" as const,
    expenseId: "expense", journeyId: "journey", isBusy: () => false, setBusy: vi.fn(),
  };
  state.choice = choice;
  const route = LedgerCurrencyPickerRoute();
  expect(route.type).toBe("confirm-date");
  expect(route.props.choice).toBe(choice);
  expect(route.props.isCurrent()).toBe(true);
  state.exitPending = true;
  expect(route.props.isCurrent()).toBe(false);
  state.exitPending = false;
  state.choice = { ...choice, expenseId: "different-expense" };
  expect(route.props.isCurrent()).toBe(false);
  expect(state.exit).toBeUndefined();
});

it("keeps the FX write fence synchronized through a refused exit, then detaches at unmount", () => {
  let readExitPending: (() => boolean) | undefined;
  state.choice = {
    kind: "fx-details", titleKey: "ui.rateDetails",
    read: () => null, subscribe: () => () => {},
    isBusy: () => false, onOpen: vi.fn(), onClose: vi.fn(),
    bindExitPending: read => { readExitPending = read; },
  };
  const route = LedgerCurrencyPickerRoute();
  route.type(route.props);
  expect(readExitPending?.()).toBe(false);
  state.exitPending = true;
  expect(readExitPending?.()).toBe(true);
  state.exitPending = false;
  expect(readExitPending?.()).toBe(false);
  state.layoutCleanup?.();
  expect(readExitPending).toBeUndefined();
});


it("shows a retry state for rate details after losing the originating Expense", () => {
  state.presentation = "fx-details";
  const route = LedgerCurrencyPickerRoute();
  expect(route.props.title).toBe("Rate details");
  expect(route.props.children.type).toBe("empty");
  expect(route.props.children.props.children).toBe("Try again.");
  expect(route.props.action).toBeUndefined();
});
