import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { LinkedItemExpenses } from "./LinkedItemExpenses";
import { ImmersiveSectionCard, ImmersiveSectionRow } from "./ImmersiveSectionCard";

type Row = { id: string; title: string; original: { minor: number; currency: string; scale: number } };
const state = vi.hoisted(() => ({
  hooks: [] as unknown[], cursor: 0, rows: [] as Row[],
  focus: undefined as undefined | (() => () => void),
  source: vi.fn(), choices: vi.fn(), resolve: vi.fn(), push: vi.fn(), alert: vi.fn(),
}));
vi.mock("react", async load => ({
  ...(await load<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useRef(initial: unknown) {
    const index = state.cursor++;
    return (state.hooks[index] ??= { current: initial });
  },
  useState(initial: unknown) {
    const index = state.cursor++;
    if (!(index in state.hooks)) state.hooks[index] = initial;
    return [state.hooks[index], (next: unknown) => { state.hooks[index] = next; }];
  },
}));
vi.mock("react-native", () => ({ Alert: { alert: state.alert } }));
vi.mock("expo-router", () => ({
  router: { push: state.push },
  useFocusEffect: (callback: () => () => void) => { state.focus = callback; },
  useNavigation: () => ({ isFocused: () => true }),
}));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => 3 }));
vi.mock("@/data/operations/ledgerActivity", () => ({ subscribeLedgerOperationalSyncCompletion: () => () => {} }));
vi.mock("@/data/operations/ledgerExpenseTripItems", () => ({
  readNewExpenseItemSource: state.source,
  openExpenseItemRelations: state.choices,
  observeLedgerItemExpenses: (_item: string, _trip: string, _generation: number, publish: (rows: Row[]) => void) => {
    queueMicrotask(() => publish(state.rows));
    return { resolve: state.resolve, dispose: () => {} };
  },
}));
vi.mock("@/components/SheetActionOverlay", () => ({ SheetActionOverlay: () => null }));
vi.mock("@/features/ledger/MoneyText", () => ({ MoneyText: () => null }));
vi.mock("@/ui/controls", () => ({ UiText: () => null }));
vi.mock("@/ui/forms", () => ({ UiFormRow: () => null }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("./ImmersiveSectionCard", () => ({ ImmersiveSectionCard: () => null, ImmersiveSectionRow: () => null }));

const onAdd = vi.fn();
const wrapper = LinkedItemExpenses({ tripId: "trip", itemId: "item", generation: 3, onAdd });
function card() {
  state.cursor = 0;
  const section = wrapper.type as (props: typeof wrapper.props) => ReactElement<Parameters<typeof ImmersiveSectionCard>[0]> | null;
  return section(wrapper.props);
}
function rows() {
  const children = card()?.props.children;
  const entries = Array.isArray(children) ? children.flat() : [children];
  return entries.filter((entry): entry is ReactElement<Parameters<typeof ImmersiveSectionRow>[0]> =>
    Boolean(entry && typeof entry === "object" && "type" in entry && entry.type === ImmersiveSectionRow));
}
function received(title: string) {
  return rows().find(row => row.props.title === title);
}
async function focus() {
  card();
  state.focus?.();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.clearAllMocks();
  state.hooks = [];
  state.rows = [];
  state.source.mockResolvedValue({ title: "Item" });
  state.choices.mockResolvedValue({ choices: [{ expenseId: "old", linkId: null }], change: vi.fn() });
  state.resolve.mockImplementation(async id => ({ id }));
});

it("has only the Add row on an empty writable card and preserves the first Link option", async () => {
  await focus();
  expect(card()?.type).toBe(ImmersiveSectionCard);
  expect(card()?.props.manage).toBeUndefined();
  expect(rows().map(row => row.props.title)).toEqual(["Add expense"]);
  received("Add expense")?.props.onPress?.();
  const actions = state.alert.mock.calls[0][2];
  expect(actions.map((action: { text: string }) => action.text)).toContain("Link existing expense");
  actions.find((action: { text: string }) => action.text === "Add expense").onPress();
  expect(onAdd).toHaveBeenCalledOnce();
});

it("preserves independent link authority when auto-link creation is unavailable", async () => {
  state.source.mockResolvedValue(null);
  await focus();
  expect(rows().map(row => row.props.title)).toEqual(["Link existing expense"]);
  expect(card()?.props.manage).toBeUndefined();
  received("Link existing expense")?.props.onPress?.();
  expect(state.alert).not.toHaveBeenCalled();
  expect(onAdd).not.toHaveBeenCalled();
});

it.each(["NZD", "USD"])("keeps original money and avoids a misleading combined total with %s", async currency => {
  state.source.mockResolvedValue(null);
  state.choices.mockResolvedValue(null);
  state.rows = [
    { id: "one", title: "One", original: { minor: 100, currency: "NZD", scale: 2 } },
    { id: "two", title: "Two", original: { minor: 200, currency, scale: 2 } },
  ];
  await focus();
  expect(rows().map(row => row.props.title)).toEqual(currency === "NZD" ? ["One", "Two", "Total linked expenses"] : ["One", "Two"]);
  if (currency === "NZD") expect((received("Total linked expenses")?.props.amount as ReactElement).props).toMatchObject({ minor: 300, currency });
  expect(card()?.props.manage).toBeUndefined();
  received("Two")?.props.onPress?.();
  await Promise.resolve();
  expect(state.push).toHaveBeenCalledWith({ pathname: "/trip-expense/[id]", params: { id: "two" } });
});
