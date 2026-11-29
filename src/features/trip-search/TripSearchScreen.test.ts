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
  onFocus: undefined as undefined | (() => void),
  focused: true,
  scroll: vi.fn(),
  offline: false,
  recents: { list: vi.fn(), record: vi.fn(), remove: vi.fn(), clear: vi.fn() },
  params: { entry: "HOME", tripId: "trip" },
  generation: 1,
  direct: null as any,
  push: vi.fn(),
  select: vi.fn(),
  reader: { page: vi.fn(), validate: vi.fn(), resolve: vi.fn() },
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
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/data/repositories/searchRecentRepository", () => ({
  searchRecentRepository: state.recents,
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => state.params,
  useNavigation: () => ({ isFocused: () => state.focused }),
  useFocusEffect: (effect: () => void) => { state.onFocus = effect; },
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
vi.mock("@/features/day-feed/TripViewContext", () => ({
  useTripView: () => ({
    resumeView: { tripId: "trip", zone: "Pacific/Auckland", generation: 1 },
    select: state.select,
  }),
}));
vi.mock("@/features/day-feed/DayFeed", () => ({
  DayFeed: (p: any) => {
    state.direct = p;
    return createElement("aside", {}, p.directItem.itemId);
  },
}));
vi.mock("@/features/day-feed/coreExperienceRenderer", () => ({
  createCoreExperienceRenderer: () => null,
}));
vi.mock("@/ui/controls", () => ({
  UiButton: (p: any) => {
    state.actions.push(p);
    return createElement("button", {}, p.label);
  },
  UiText: (p: any) => createElement("span", {}, p.children),
}));
vi.mock("@/ui/forms", () => ({
  UiFormRow: (p: any) => {
    state.actions.push(p);
    return createElement("button", {}, p.label);
  },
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
  state.direct = null;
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
it("fresh normal resolution uses existing directItem overlay; close preserves query/scope/category and never selects active Trip", async () => {
  state.reader.resolve.mockResolvedValue({
    kind: "ITEM",
    itemId: "item",
    proof,
    projection: { version: 2, items: [] },
    date: "2027-01-27",
    zone: "Pacific/Auckland",
    services: {},
  });
  await query();
  await state.actions.find((p) => p.label === "Museum").onPress();
  render();
  expect(state.reader.resolve).toHaveBeenCalledWith(result, proof, {
    tripId: "trip",
    zone: "Pacific/Auckland",
    generation: 1,
  });
  expect(state.direct.directItem.itemId).toBe("item");
  expect(state.direct.presentation).toBeUndefined();
  state.direct.directItem.onClose();
  render();
  expect(state.direct).toBeNull();
  expect(state.input.value).toBe("Museum");
  expect(state.select).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
});
it("deleted/unavailable resolution cannot route; Account generation remount key prevents ABA state reuse", async () => {
  state.reader.resolve.mockResolvedValue(null);
  await query();
  await state.actions.find((p) => p.label === "Museum").onPress();
  render();
  expect(state.direct).toBeNull();
  expect(state.push).not.toHaveBeenCalled();
  const a = TripSearchScreen().key;
  state.generation = 2;
  const b = TripSearchScreen().key;
  state.generation = 3;
  const again = TripSearchScreen().key;
  expect(a).not.toBe(b);
  expect(a).not.toBe(again);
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
  expect(state.select).not.toHaveBeenCalled();
});
it("a delayed earlier Item tap cannot replace the latest detail or reopen after Close", async () => {
  state.reader.page.mockImplementation(async (input: any) => ({
    ...page,
    key: JSON.stringify([input.query, input.tripId, input.category]),
    results: [result, { ...result, id: "later", title: "Later Museum" }],
  }));
  let finish!: (value: unknown) => void;
  state.reader.resolve
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({
      kind: "ITEM",
      itemId: "later",
      proof,
      projection: { version: 2, items: [] },
      date: "2027-01-27",
      zone: "Pacific/Auckland",
      services: {},
    });
  await query();
  state.actions.find((p) => p.label === "Museum").onPress();
  state.actions.find((p) => p.label === "Later Museum").onPress();
  await Promise.resolve();
  render();
  expect(state.direct.directItem.itemId).toBe("later");
  state.direct.directItem.onClose();
  finish({
    kind: "ITEM",
    itemId: "item",
    proof,
    projection: { version: 2, items: [] },
    date: "2027-01-27",
    zone: "Pacific/Auckland",
    services: {},
  });
  await Promise.resolve();
  render();
  expect(state.direct).toBeNull();
  expect(state.input.value).toBe("Museum");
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

it("restores the exact scroll after Immersive Close while retaining query and selected category", async () => {
  state.reader.resolve.mockResolvedValue({
    kind: "ITEM",
    itemId: "item",
    proof,
    projection: { version: 2, items: [{ itemId: "item", family: "P6" }] },
    date: "2027-01-27",
    zone: "Pacific/Auckland",
    services: {},
  });
  await query();
  state.actions.find((p) => p.label === "Itinerary (1)").onPress();
  render();
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 678 } } });
  await state.actions.find((p) => p.label === "Museum").onPress();
  render();
  const header = state.direct.presentation.renderImmersiveHeader(state.direct.directItem.onClose);
  expect(header.props.children.props.label).toBe("Close");
  header.props.children.props.onPress();
  render();
  expect(state.scroll).toHaveBeenLastCalledWith({ offset: 678, animated: false });
  expect(state.input.value).toBe("Museum");
  expect(state.actions.find((p) => p.label === "Itinerary (1)").selected).toBe(true);
});
it("opens a local P1 through its existing detail stack without selecting the Trip", async () => {
  state.reader.resolve.mockResolvedValue({
    kind: "ITEM_DETAIL_ROUTE",
    family: "P1",
    tripId: "trip",
    itemId: "item",
  });
  await query();
  await state.actions.find((action) => action.label === "Museum").onPress();
  expect(state.push).toHaveBeenLastCalledWith({
    pathname: "/p1-detail",
    params: { tripId: "trip", itemId: "item" },
  });
  expect(state.select).not.toHaveBeenCalled();
  expect(state.input.value).toBe("Museum");
});
it("restores the pre-navigation position when the native stack resets the covered search list", async () => {
  state.reader.resolve.mockResolvedValue({
    kind: "ITEM_DETAIL_ROUTE",
    family: "P1",
    tripId: "trip",
    itemId: "item",
  });
  await query();
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 678 } } });
  await state.actions.find((action) => action.label === "Museum").onPress();
  expect(state.push).toHaveBeenCalledOnce();
  state.focused = false;
  state.list.onScrollBeginDrag();
  state.list.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
  state.focused = true;
  state.onFocus?.();
  expect(state.scroll).toHaveBeenLastCalledWith({ offset: 678, animated: false });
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
