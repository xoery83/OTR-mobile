import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TripSearchScreen } from "./TripSearchScreen";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
const state = vi.hoisted(() => ({
  hooks: [] as any[],
  cursor: 0,
  effects: [] as (() => void)[],
  actions: [] as any[],
  input: null as any,
  list: null as any,
  onFocus: undefined as undefined | (() => void | (() => void)),
  focused: true,
  scroll: vi.fn(),
  offline: false,
  recents: { list: vi.fn(), record: vi.fn(), remove: vi.fn(), clear: vi.fn() },
  params: { entry: "HOME", tripId: "trip" },
  generation: 1,
  push: vi.fn(),
  reader: { page: vi.fn(), validate: vi.fn(), resolve: vi.fn() },
  subscribeCompletion: vi.fn(),
}));
vi.mock("@/data/operations/ledgerActivity", () => ({
  subscribeLedgerOperationalSyncCompletion: state.subscribeCompletion,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: any) => {
    const i = state.cursor++;
    if (!(i in state.hooks))
      state.hooks[i] = typeof initial === "function" ? initial() : initial;
    return [
      state.hooks[i],
      (next: any) => {
        state.hooks[i] = typeof next === "function" ? next(state.hooks[i]) : next;
      },
    ];
  },
  useRef: (initial: any) => {
    const i = state.cursor++;
    if (!(i in state.hooks)) state.hooks[i] = { current: initial };
    return state.hooks[i];
  },
  useCallback: (fn: any) => fn,
  useSyncExternalStore: () => state.generation,
  useLayoutEffect: (fn: () => void) => fn(),
  useEffect: (fn: () => void) => {
    state.effects.push(fn);
  },
}));
vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  return {
    View: (p: any) => createElement("div", {}, p.children),
    Text: (p: any) => createElement("span", {}, p.children),
    StyleSheet: { create: (v: any) => v },
    Keyboard: { dismiss: vi.fn() },
    ScrollView: (p: any) => createElement("section", {}, p.children),
    Pressable: (p: any) => {
      state.actions.push({ ...p, label: p.accessibilityLabel?.split(", ")[0] });
      return createElement("button", {}, p.children);
    },
    FlatList: (p: any) => {
      state.list = p;
      if (p.ref) p.ref.current = { scrollToOffset: state.scroll };
      return createElement(
        "main",
        {},
        p.ListHeaderComponent,
        p.data.length
          ? p.data.map((item: any) =>
              createElement("div", { key: p.keyExtractor(item) }, p.renderItem({ item })),
            )
          : p.ListEmptyComponent,
        p.ListFooterComponent,
      );
    },
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  };
});
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "div" }));
vi.mock("expo-network", () => ({
  useNetworkState: () => ({ isConnected: !state.offline }),
}));
vi.mock("@/components/AppIcon", () => ({
  AppIcon: ({ name }: { name: string }) => createElement("i", { "data-symbol": name }),
}));
vi.mock("@/data/repositories/searchRecentRepository", () => ({
  searchRecentRepository: state.recents,
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => state.params,
  useNavigation: () => ({ isFocused: () => state.focused }),
  useFocusEffect: (effect: () => void | (() => void)) => { state.onFocus = effect; },
  router: { push: state.push },
  Stack: { Screen: () => null },
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/data/repositories/tripSearchRepository", () => ({
  readTripSearchRepository: async () => state.reader,
}));
vi.mock("@/ui/controls", () => ({
  UiButton: (p: any) => {
    state.actions.push(p);
    return createElement("button", {}, p.label);
  },
  UiText: (p: any) => createElement("span", {}, p.children),
}));
vi.mock("@/ui/forms", () => ({
  UiChoiceChip: (p: any) => {
    state.actions.push(p);
    return createElement("button", {}, p.label);
  },
  UiTextInput: (p: any) => {
    state.input = p;
    return createElement("input", { value: p.value, readOnly: true });
  },
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => {} }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
function render() {
  state.cursor = 0;
  state.actions = [];
  state.effects = [];
  return renderToStaticMarkup(createElement(TripSearchScreen));
}
const scope = { accountId: "account", generation: 1 },
  proof = {
    scope,
    tripId: "trip",
    fingerprint: "fixture-ui-proof",
    inventory: "fixture",
  };
const result = {
  category: "ITINERARY",
  id: "item",
  tripId: "trip",
  tripName: "Original Trip",
  title: "Museum",
  date: "2027-01-27",
  family: "P1",
  rank: 1,
};
const page = {
  scope,
  key: JSON.stringify(["Museum", "trip", "ALL"]),
  inventory: "fixture",
  results: [result],
  proofs: [proof],
  cursor: null,
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  state.hooks = [];
  state.cursor = 0;
  state.effects = [];
  state.params = { entry: "HOME", tripId: "trip" };
  state.generation = 1;
  state.offline = false;
  state.focused = true;
  state.recents.list.mockResolvedValue([]);
  state.recents.record.mockResolvedValue([]);
  state.recents.clear.mockResolvedValue([]);
  state.recents.remove.mockResolvedValue([]);
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => {
    fn();
    return 0;
  });
  state.reader.validate.mockResolvedValue(true);
  state.reader.page.mockImplementation(async (input: any) => ({
    ...page,
    key: JSON.stringify([input.query, input.tripId, input.category]),
    results: input.query ? [result] : [],
  }));
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
async function query() {
  render();
  state.input.onChangeText("Museum");
  render();
  state.effects[1]();
  await vi.advanceTimersByTimeAsync(250);
  render();
}
it("keeps entry scope fixed and filters one shared query revision without a scope selector or debug controls", async () => {
  await query();
  expect(state.input.value).toBe("Museum");
  expect(
    state.actions.some(
      (p) =>
        p.label === "All Trips" || p.label === "Current Trip" || p.label === "Refresh",
    ),
  ).toBe(false);
  expect(state.actions.some((p) => p.label.startsWith("Trips ("))).toBe(false);
  expect(state.actions.find((p) => p.label === "All (1)").selected).toBe(true);
  state.actions.find((p) => p.label === "Itinerary (1)").onPress();
  render();
  expect(state.input.value).toBe("Museum");
  expect(state.actions.find((p) => p.label === "Itinerary (1)").selected).toBe(true);
  expect(
    state.reader.page.mock.calls.every(
      ([input]) => input.tripId === "trip" && input.category === "ALL",
    ),
  ).toBe(true);
});
it("deleted/unavailable resolution cannot route; Account generation remount key prevents ABA state reuse", async () => {
  state.reader.resolve.mockResolvedValue(null);
  await query();
  await state.actions.find((p) => p.label === "Museum").onPress();
  render();
  expect(state.push).not.toHaveBeenCalled();
  const a = TripSearchScreen().key;
  state.generation = 2;
  const b = TripSearchScreen().key;
  state.generation = 3;
  const again = TripSearchScreen().key;
  expect(a).not.toBe(b);
  expect(a).not.toBe(again);
});
it("retires visible results and the in-flight detail open when the owning Trip changes", async () => {
  await query();
  state.effects[3]();
  const [notify] = state.subscribeCompletion.mock.calls[0];
  let finishOpen!: (route: unknown) => void;
  state.reader.resolve.mockReturnValueOnce(new Promise((resolve) => { finishOpen = resolve; }));
  const open = state.actions.find((p) => p.label === "Museum").onPress();
  notify({ ...scope, accountId: "other", journeyIds: ["trip"] });
  expect(state.reader.page).toHaveBeenCalledOnce();
  state.reader.page.mockResolvedValueOnce({ ...page, results: [] });
  notify({ ...scope, journeyIds: ["trip"] });
  render();
  expect(state.actions.some((p) => p.label === "Museum")).toBe(false);
  finishOpen({ kind: "ITEM_DETAIL_ROUTE", family: "P1", tripId: "trip", itemId: "item" });
  await open;
  expect(state.push).not.toHaveBeenCalled();
});
it("Trip resolution uses the existing route with target scope without active-Trip or bookmark writes", async () => {
  state.reader.page.mockImplementation(async (input: any) => ({
    ...page,
    key: JSON.stringify([input.query, input.tripId, input.category]),
    results: [{ ...result, category: "TRIPS", id: "trip" }],
  }));
  state.params = { entry: "MY_TRIPS", tripId: "trip" };
  state.reader.resolve.mockResolvedValue({ kind: "TRIP", tripId: "trip" });
  await query();
  await state.actions.find((p) => p.label === "Museum").onPress();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/search-trip",
    params: { tripId: "trip", view: "home" },
  });
});
it("a delayed earlier Item tap cannot open a second native detail", async () => {
  state.reader.page.mockImplementation(async (input: any) => ({
    ...page,
    key: JSON.stringify([input.query, input.tripId, input.category]),
    results: [result, { ...result, id: "later", title: "Later Museum" }],
  }));
  let finish!: (value: unknown) => void;
  state.reader.resolve
    .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce({
      kind: "ITEM_DETAIL_ROUTE",
      family: "P6",
      itemId: "later",
      tripId: "trip",
    });
  await query();
  const pending = state.actions.find((p) => p.label === "Museum").onPress();
  await state.actions.find((p) => p.label === "Later Museum").onPress();
  finish({ kind: "ITEM_DETAIL_ROUTE", family: "P6", itemId: "item", tripId: "trip" });
  await pending;
  expect(state.push.mock.calls).toEqual([[{
    pathname: "/p6-detail",
    params: { tripId: "trip", itemId: "later" },
  }]]);
});

it("a resolved Item cannot open after Search loses native focus", async () => {
  let finish!: (value: unknown) => void;
  state.reader.resolve.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  await query();
  const pending = state.actions.find((p) => p.label === "Museum").onPress();
  state.focused = false;
  finish({ kind: "ITEM_DETAIL_ROUTE", family: "P6", itemId: "item", tripId: "trip" });
  await pending;
  expect(state.push).not.toHaveBeenCalled();
});

it("keeps a selected zero-count category explicit in global scope", async () => {
  state.params = { entry: "MY_TRIPS", tripId: "trip" };
  await query();
  state.actions.find((p) => p.label === "Trips (0)").onPress();
  render();
  expect(state.actions.find((p) => p.label === "Trips (0)").selected).toBe(true);
  expect(state.reader.page.mock.calls[0][0].tripId).toBeNull();
});
it("review: late target resolution cannot push after account-generation unmount", async () => {
  state.params = { entry: "MY_TRIPS", tripId: "trip" };
  state.reader.page.mockImplementation(async (input: any) => ({
    ...page,
    key: JSON.stringify([input.query, input.tripId, input.category]),
    results: [{ ...result, category: "TRIPS", id: "trip" }],
  }));
  let finish!: (v: unknown) => void;
  state.reader.resolve.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await query();
  const pending = state.actions.find((p) => p.label === "Museum").onPress();
  const cleanup = state.effects[1]() as unknown as () => void;
  cleanup();
  state.generation = 2;
  finish({ kind: "TRIP", tripId: "trip" });
  await pending;
  expect(state.push).not.toHaveBeenCalled();
});

it("review: malformed-but-schema-accepted cached Trip date must not crash Search", async () => {
  state.reader.page.mockImplementation(async (input: any) => ({
    ...page,
    key: JSON.stringify([input.query, input.tripId, input.category]),
    results: [{ ...result, category: "TRIPS", id: "trip", date: "unknown-date" }],
  }));
  await expect(query()).resolves.toBeUndefined();
});

it.each(["P1", "P2", "P3", "P4", "P5", "P6"])(
  "opens %s through its owning detail with no temporal or Trip-selection input",
  async (family) => {
    state.reader.resolve.mockResolvedValue({
      kind: "ITEM_DETAIL_ROUTE",
      family,
      tripId: "trip",
      itemId: "item",
    });
    await query();
    await state.actions.find((action) => action.label === "Museum").onPress();
    expect(state.reader.resolve).toHaveBeenCalledWith(result, proof);
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: `/${family.toLowerCase()}-detail`,
      params: { tripId: "trip", itemId: "item" },
    });
  },
);
it("restores the pre-navigation position when the native stack resets the covered search list", async () => {
  state.reader.resolve.mockResolvedValue({
    kind: "ITEM_DETAIL_ROUTE",
    family: "P1",
    tripId: "trip",
    itemId: "item",
  });
  await query();
  state.actions.find((p) => p.label === "Itinerary (1)").onPress();
  render();
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 678 } } });
  await state.actions.find((action) => action.label === "Museum").onPress();
  expect(state.push).toHaveBeenCalledOnce();
  state.focused = false;
  state.list.onScrollBeginDrag();
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
  state.focused = true;
  state.onFocus?.();
  expect(state.scroll).toHaveBeenLastCalledWith({ offset: 678, animated: false });
  expect(state.input.value).toBe("Museum");
  expect(state.actions.find((p) => p.label === "Itinerary (1)").selected).toBe(true);
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 678 } } });
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
  state.list.onContentSizeChange();
  expect(state.scroll).toHaveBeenLastCalledWith({ offset: 678, animated: false });
  state.list.onScrollBeginDrag();
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 320 } } });
  state.list.onContentSizeChange();
  expect(state.scroll).toHaveBeenLastCalledWith({ offset: 320, animated: false });

  await state.actions.find((action) => action.label === "Museum").onPress();
  state.focused = false;
  state.list.onScrollToTop();
  state.focused = true;
  state.onFocus?.();
  expect(state.scroll).toHaveBeenLastCalledWith({ offset: 320, animated: false });
  state.list.onScrollToTop();
  state.list.onContentSizeChange();
  expect(state.scroll).toHaveBeenLastCalledWith({ offset: 0, animated: false });
});
it("shows the standard search field and recent searches on the empty screen", () => {
  const html = render();
  expect(state.input.variant).toBe("search");
  expect(html).toContain("Recent Searches");
  expect(html).not.toContain("Browse Categories");
  expect(state.actions).toEqual([]);
});
it("offers Clear only for the current scope and sends that scope to the repository", async () => {
  const global = { query: "Tokyo", tripId: null };
  state.recents.list.mockResolvedValue([global]);
  render();
  state.effects[0]();
  await Promise.resolve();
  expect(render()).not.toContain("Clear recent searches");

  state.recents.list.mockResolvedValue([global, { query: "Museum", tripId: "trip" }]);
  state.recents.clear.mockResolvedValue([global]);
  state.effects[0]();
  await Promise.resolve();
  expect(render()).toContain("Clear recent searches");
  const clear = state.actions.find((p) => p.label === "Clear recent searches").onPress;
  clear();
  await Promise.resolve();
  expect(state.recents.clear).toHaveBeenCalledWith("trip");
  expect(render()).not.toContain("Clear recent searches");
  state.generation += 1;
  clear();
  expect(state.recents.clear).toHaveBeenCalledTimes(1);
});
it("does not save typed prefixes; Return or opened results commit a scoped recent search", async () => {
  await query();
  expect(state.recents.record).not.toHaveBeenCalled();
  state.input.onSubmitEditing();
  await Promise.resolve();
  expect(state.recents.record).toHaveBeenCalledWith({ query: "Museum", tripId: "trip" });
});
it("distinguishes offline local absence from no matching online results", async () => {
  state.reader.page.mockImplementation(async (input: any) => ({
    ...page,
    key: JSON.stringify([input.query, input.tripId, input.category]),
    results: [],
  }));
  await query();
  expect(render()).toContain("No matches found.");
  state.offline = true;
  expect(render()).toContain("No local matches");
  expect(render()).toContain("Offline · Local results");
});
it("a completed older query cannot overwrite a later query or its counts", async () => {
  let finish!: (value: any) => void;
  state.reader.page.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render();
  state.input.onChangeText("old");
  render();
  state.effects[1]();
  await vi.advanceTimersByTimeAsync(250);
  state.input.onChangeText("new");
  render();
  state.effects[1]();
  await vi.advanceTimersByTimeAsync(250);
  render();
  finish({
    ...page,
    key: JSON.stringify(["old", "trip", "ALL"]),
    results: [{ ...result, title: "Old stale result" }],
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(render()).not.toContain("Old stale result");
  expect(state.input.value).toBe("new");
  expect(state.actions.find((p) => p.label === "All (1)")).toBeDefined();
});

it("does not publish a synthetic old-account result when validation finishes after a switch", async () => {
  let finish!: (value: boolean) => void;
  state.reader.validate.mockReturnValueOnce(new Promise<boolean>((resolve) => {
    finish = resolve;
  }));
  render();
  state.input.onChangeText("Museum");
  render();
  state.effects[1]();
  await vi.advanceTimersByTimeAsync(250);
  expect(state.reader.validate).toHaveBeenCalledTimes(1);

  state.generation += 1;
  finish(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(render()).not.toContain("Original Trip");
  expect(state.list.data).toEqual([]);
});
it("an old periodic permission check cannot clear a newer query after an async failure", async () => {
  await query();
  let reject!: (error: Error) => void;
  state.reader.validate.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const dispose = state.effects[2]() as unknown as () => void;
  await vi.advanceTimersByTimeAsync(2000);
  state.input.onChangeText("new");
  render();
  state.effects[1]();
  await vi.advanceTimersByTimeAsync(250);
  render();
  reject(new Error("old check failed"));
  await Promise.resolve();
  await Promise.resolve();
  expect(render()).not.toContain("Search is unavailable.");
  expect(state.actions.find((p) => p.label === "All (1)")).toBeDefined();
  dispose();
});

it.each([
  "initial resolution positive",
  "initial resolution unavailable",
  "waiting for the replacement",
  "deleted",
  "family changed",
  "different account",
  "fresh proof denied",
  "query changed",
  "category changed",
  "blurred and refocused",
])("uses only a fresh exact-row resolution after a periodic P3 refresh: %s", async (change) => {
  const selected = { ...result, family: "P3" };
  const resolved = { kind: "ITEM_DETAIL_ROUTE", family: "P3", itemId: "item", tripId: "trip" };
  state.reader.page.mockResolvedValue({ ...page, results: [selected] });
  let finish!: (value: unknown) => void;
  state.reader.resolve.mockReset()
    .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValue(change === "fresh proof denied" ? null : resolved);
  await query();
  const loseFocus = state.onFocus?.();
  const stopPoll = state.effects[2]() as unknown as () => void;
  const nextScope = change === "different account" ? { ...scope, accountId: "other" } : scope;
  const nextProof = { ...proof, scope: nextScope, inventory: "new-inventory" };
  const nextRow = { ...selected, title: "Museum stay", family: change === "family changed" ? "P6" : "P3" };
  const nextPage = { ...page, scope: nextScope, inventory: nextProof.inventory,
    results: change === "deleted" ? [] : [nextRow], proofs: [nextProof] };
  let finishPage: ((value: unknown) => void) | undefined;
  if (change === "waiting for the replacement")
    state.reader.page.mockReturnValueOnce(new Promise((resolve) => { finishPage = resolve; }));
  else state.reader.page.mockResolvedValueOnce(nextPage);

  state.actions.find((p) => p.label === "Museum").onPress();
  state.reader.validate.mockResolvedValueOnce(false);
  await vi.advanceTimersByTimeAsync(2000);
  if (change === "query changed") state.input.onChangeText("Changed");
  if (change === "category changed") {
    render();
    state.actions.find((p) => p.label === "Itinerary (1)").onPress();
  }
  if (change === "blurred and refocused") {
    state.focused = false;
    if (typeof loseFocus === "function") loseFocus();
    state.focused = true;
  }
  finish(change === "initial resolution unavailable" ? null : resolved);
  await vi.advanceTimersByTimeAsync(0);
  if (finishPage) {
    expect(state.push).not.toHaveBeenCalled();
    finishPage(nextPage);
    await vi.advanceTimersByTimeAsync(0);
  }
  const shouldOpen = change.startsWith("initial resolution") || change === "waiting for the replacement";
  expect(state.reader.resolve.mock.calls).toEqual([
    [selected, proof],
    ...(shouldOpen || change === "fresh proof denied" ? [[nextRow, nextProof]] : []),
  ]);
  expect(state.push.mock.calls).toEqual(shouldOpen ? [[{
    pathname: "/p3-detail", params: { tripId: "trip", itemId: "item" },
  }]] : []);
  stopPoll();
});

it("a second refresh during fresh P3 resolution does not re-open from a third page", async () => {
  const selected = { ...result, family: "P3" };
  state.reader.page.mockResolvedValue({ ...page, results: [selected] });
  let finishFirst!: (value: unknown) => void;
  let finishSecond!: (value: unknown) => void;
  state.reader.resolve.mockReset()
    .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
    .mockReturnValueOnce(new Promise((resolve) => { finishSecond = resolve; }));
  const resolved = { kind: "ITEM_DETAIL_ROUTE", family: "P3", itemId: "item", tripId: "trip" };
  await query();
  const stopPoll = state.effects[2]() as unknown as () => void;
  state.actions.find((p) => p.label === "Museum").onPress();
  state.reader.validate.mockResolvedValueOnce(false);
  await vi.advanceTimersByTimeAsync(2000);
  finishFirst(resolved);
  await vi.advanceTimersByTimeAsync(0);
  expect(state.reader.resolve).toHaveBeenCalledTimes(2);
  state.reader.validate.mockResolvedValueOnce(false);
  await vi.advanceTimersByTimeAsync(2000);
  finishSecond(resolved);
  await vi.advanceTimersByTimeAsync(0);
  expect(state.reader.resolve).toHaveBeenCalledTimes(2);
  expect(state.push).not.toHaveBeenCalled();
  stopPoll();
});

it.each([false, true])(
  "waits for an existing passive check when the tapped P3 proof resolves unavailable first: %s",
  async (stillValid) => {
    const selected = { ...result, family: "P3" };
    const nextRow = { ...selected, title: "Museum stay" };
    const nextProof = { ...proof, inventory: "new-inventory" };
    const nextPage = {
      ...page, inventory: nextProof.inventory, results: [nextRow], proofs: [nextProof],
    };
    const resolved = {
      kind: "ITEM_DETAIL_ROUTE", family: "P3", itemId: "item", tripId: "trip",
    };
    state.reader.page.mockResolvedValue({ ...page, results: [selected] });
    let finishResolve!: (value: unknown) => void;
    let finishValidate!: (value: boolean) => void;
    state.reader.resolve.mockReset()
      .mockReturnValueOnce(new Promise((resolve) => { finishResolve = resolve; }))
      .mockResolvedValueOnce(resolved);
    await query();
    const stopPoll = state.effects[2]() as unknown as () => void;
    try {
      if (!stillValid) state.reader.page.mockResolvedValueOnce(nextPage);
      state.reader.validate.mockReturnValueOnce(
        new Promise((resolve) => { finishValidate = resolve; }),
      );
      await vi.advanceTimersByTimeAsync(2000);
      expect(finishValidate).toBeDefined();
      state.actions.find((p) => p.label === "Museum").onPress();
      finishResolve(null);
      await vi.advanceTimersByTimeAsync(0);
      expect(state.reader.page).toHaveBeenCalledTimes(1);
      expect(state.push).not.toHaveBeenCalled();

      finishValidate(stillValid);
      await vi.advanceTimersByTimeAsync(0);
      expect(state.reader.page).toHaveBeenCalledTimes(stillValid ? 1 : 2);
      expect(state.reader.resolve.mock.calls).toEqual(
        stillValid ? [[selected, proof]] : [[selected, proof], [nextRow, nextProof]],
      );
      expect(state.push.mock.calls).toEqual(stillValid ? [] : [[{
        pathname: "/p3-detail", params: { tripId: "trip", itemId: "item" },
      }]]);
      if (stillValid) expect(render()).toContain("Search is unavailable.");
    } finally {
      stopPoll();
    }
  },
);

it("renders the authorized family and transport symbols even for identical titles", async () => {
  const rows = [
    ["P1", undefined, "mappin.and.ellipse", "Plan"],
    ["P2", undefined, "airplane", "Flight"],
    ["P3", undefined, "bed.double", "Stay"],
    ["P4", undefined, "car", "Rental"],
    ["P5", undefined, "tram", "Transport"],
    ["P5", "WATER_TAXI", "ferry", "Water taxi"],
    ["P5", "TRAIN", "tram.fill", "Train"],
    ["P6", undefined, "ticket", "Activity"],
    [null, undefined, "list.bullet", "Itinerary"],
  ] as const;
  state.reader.page.mockResolvedValue({
    ...page,
    results: rows.map(([family, transportSubtype], index) => ({
      ...result,
      id: String(index),
      family,
      transportSubtype,
    })),
  });
  await query();
  const html = render();
  const labels = state.actions.filter((action) => action.label === "Museum");
  for (const [index, [, , icon, label]] of rows.entries()) {
    expect(html).toContain(`data-symbol="${icon}"`);
    expect(labels[index].accessibilityLabel).toContain(`Museum, ${label},`);
  }
});
