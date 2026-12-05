import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { LinkedExpenseManagement, LinkedItemExpenses } from "./LinkedItemExpenses";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import TripItemExpenseLinksLayout from "../../../app/trip-item-expense-links/_layout";
import { ImmersiveSectionCard, ImmersiveSectionRow } from "./ImmersiveSectionCard";

type Row = { id: string; linkedServerId?: string; title: string; original: { minor: number; currency: string; scale: number } };
const state = vi.hoisted(() => ({
  hooks: [] as unknown[], cursor: 0, rows: [] as Row[], generation: 3, isPad: false,
  focus: undefined as undefined | (() => () => void),
  source: vi.fn(), choices: vi.fn(), resolve: vi.fn(), push: vi.fn(), alert: vi.fn(), actionSheet: vi.fn(),
}));
vi.mock("react", async load => ({
  ...(await load<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useContext: () => null,
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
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
vi.mock("react-native", () => ({
  View: "View",
  Alert: { alert: state.alert },
  ActionSheetIOS: { showActionSheetWithOptions: state.actionSheet },
  Platform: { OS: "ios", get isPad() { return state.isPad; } },
}));
vi.mock("expo-router", () => ({
  router: { push: state.push },
  useFocusEffect: (callback: () => () => void) => { state.focus = callback; },
  useNavigation: () => ({ isFocused: () => true }),
}));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => state.generation, subscribeAccountGeneration: vi.fn() }));
vi.mock("@/data/operations/ledgerActivity", () => ({ subscribeLedgerOperationalSyncCompletion: () => () => {} }));
vi.mock("@/data/operations/ledgerExpenseTripItems", () => ({
  readNewExpenseItemSource: state.source,
  openExpenseItemRelations: state.choices,
  observeLedgerItemExpenses: (_item: string, _trip: string, _generation: number, publish: (rows: Row[]) => void) => {
    queueMicrotask(() => publish(state.rows));
    return { resolve: state.resolve, dispose: () => {} };
  },
}));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: () => null }));
vi.mock("@/components/SheetRouteLayout", () => ({ SheetRouteLayout: () => null }));
vi.mock("@/components/SheetHost", () => ({ useSheetMotion: () => ({
  requestClose: vi.fn(), requestCloseWithAction: (action: () => void) => action(), isExitPending: () => false,
}) }));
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
  state.generation = 3;
  state.isPad = false;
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
  actions.find((action: { text: string }) => action.text === "Link existing expense").onPress();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/expenses/search",
    params: { journeyId: "trip", linkItemId: "item", linkGeneration: "3" },
  });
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

it.each(["iPhone", "iPad"])("lists only confirmed links, confirms unlink, and opens Ledger Search on %s", async device => {
  state.isPad = device === "iPad";
  const original = { minor: 100, currency: "NZD", scale: 2 };
  state.rows = [
    { id: "local", linkedServerId: "linked", title: "Linked fare", original },
    { id: "old", linkedServerId: "old", title: "Read-only link", original },
    { id: "pending", title: "Pending local write", original },
  ];
  const change = vi.fn();
  state.choices.mockResolvedValue({ choices: [
    { expenseId: "linked", title: "Linked fare", linkId: "relation" },
    { expenseId: "unlinked", title: "Unlinked hotel", linkId: null },
  ], change });

  await focus();
  card()?.props.manage?.onPress();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-item-expense-links",
    params: { tripId: "trip", itemId: "item", generation: "3" },
  });
  state.hooks = [];
  const management = () => {
    state.cursor = 0;
    return LinkedExpenseManagement({ tripId: "trip", itemId: "item", generation: 3 });
  };
  management();
  state.focus?.();
  await Promise.resolve();
  await Promise.resolve();

  const sheet = management();
  expect(sheet.type).toBe(SheetRoutePanel);
  expect(sheet.props).toMatchObject({ title: "Manage linked expenses" });
  expect(sheet.props.onBack).toBeUndefined();
  const controls = (sheet.props.children.props as {
    children: ReactElement<Parameters<typeof ImmersiveSectionRow>[0]>[];
  }).children.flat();
  expect(controls.filter(Boolean).map(row => row.props.title))
    .toEqual(["Linked fare", "Read-only link", "Link existing expense"]);
  const linked = controls.find(row => row?.props.title === "Linked fare");
  expect((linked?.props.amount as ReactElement).props).toMatchObject(original);
  expect(linked?.props.menu?.label).toBe("Actions for Linked fare");
  expect(controls.find(row => row?.props.title === "Read-only link")?.props.menu).toBeUndefined();
  linked?.props.menu?.onPress();
  if (device === "iPad") {
    expect(state.actionSheet).not.toHaveBeenCalled();
  } else {
    expect(state.alert).not.toHaveBeenCalled();
    expect(state.actionSheet.mock.calls[0][0].options).toEqual(["Unlink expense", "Cancel"]);
    state.actionSheet.mock.calls[0][1](0);
  }
  expect(state.alert.mock.calls[0]).toEqual([
    "Unlink expense",
    expect.any(String),
    [{ text: "Cancel", style: "cancel" },
      { text: "Unlink expense", style: "destructive", onPress: expect.any(Function) }],
  ]);
  expect(change).not.toHaveBeenCalled();

  controls.find(row => row?.props.title === "Link existing expense")?.props.onPress?.();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/expenses/search",
    params: { journeyId: "trip", linkItemId: "item", linkGeneration: "3" },
  });
  state.generation++;
  expect(management().props.children).toBeNull();
});

it("guards every dismissal path while the owning unlink is saving", () => {
  state.cursor = 0;
  const provider = TripItemExpenseLinksLayout();
  const { confirmClose, guardNativeBack } = provider.props.children.props;
  expect(guardNativeBack).toBe(true);
  expect(confirmClose()).toBe(true);
  provider.props.value.current = true;
  expect(confirmClose()).toBe(false);
  provider.props.value.current = false;
  expect(confirmClose()).toBe(true);
});
