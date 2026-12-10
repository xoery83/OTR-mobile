import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MyTripsHero } from "./MyTripsHero";

const state = vi.hoisted(() => ({
  page: 0,
  setPageState: vi.fn(),
  cursor: 0,
  stateCursor: 0,
  refs: [{ current: { setPage: vi.fn(), setPageWithoutAnimation: vi.fn() } }, { current: false }],
  focus: undefined as (() => () => void) | undefined,
  app: { currentState: "active" },
  reduced: false,
  reader: false,
}));

vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useRef: () => state.refs[state.cursor++],
  useState: (value: number) => state.stateCursor++ === 0
    ? [state.page, state.setPageState]
    : [value, vi.fn()],
  useCallback: (callback: unknown) => callback,
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: {
    addEventListener: () => ({ remove() {} }),
    isReduceMotionEnabled: async () => state.reduced,
    isScreenReaderEnabled: async () => state.reader,
  },
  AppState: state.app,
  Image: "img", View: "div", StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
}));
vi.mock("react-native-pager-view", () => ({ default: "pager" }));
vi.mock("expo-router", () => ({ useFocusEffect: (callback: typeof state.focus) => { state.focus = callback; } }));
vi.mock("@/ui/controls", () => ({ UiText: "span" }));
vi.mock("@/ui/locale", () => ({ t: (key: string, params?: { position?: number }) => params?.position ? `${key} ${params.position}` : key }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => {} }));
vi.mock("./tripCovers", () => ({ builtInTripCoverSource: () => 1 }));
vi.mock("../../../assets/trips/welcome/alpine.jpg", () => ({ default: 2 }));
vi.mock("../../../assets/trips/welcome/tuscany.jpg", () => ({ default: 3 }));

let stop: (() => void) | undefined;
function show(page = 0) {
  state.page = page;
  state.cursor = state.stateCursor = 0;
  const hero = MyTripsHero();
  const pager = hero.props.children[0] as ReactElement;
  return { hero, pager };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  state.app.currentState = "active";
  state.reduced = state.reader = false;
  state.refs[1].current = false;
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

it("starts on the brand slide and advances at six seconds", async () => {
  const { hero, pager } = show();
  expect(hero.props.accessibilityLabel).toBe("myTrips.hero.page 1");
  expect(pager.props).toMatchObject({ initialPage: 0 });
  stop = state.focus!();
  await vi.advanceTimersByTimeAsync(5999);
  const native = state.refs[0].current as { setPage: ReturnType<typeof vi.fn> };
  expect(native.setPage).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(native.setPage).toHaveBeenCalledExactlyOnceWith(1);
});

it("wraps from the final slide and exposes adjustable paging without visible controls", async () => {
  const { hero } = show(2);
  stop = state.focus!();
  await vi.advanceTimersByTimeAsync(6000);
  const native = state.refs[0].current as { setPageWithoutAnimation: ReturnType<typeof vi.fn> };
  expect(native.setPageWithoutAnimation).toHaveBeenCalledExactlyOnceWith(0);
  expect(state.setPageState).toHaveBeenCalledExactlyOnceWith(0);
  hero.props.onAccessibilityAction({ nativeEvent: { actionName: "decrement" } });
  expect(native.setPageWithoutAnimation).toHaveBeenLastCalledWith(1);
  expect(state.setPageState).toHaveBeenLastCalledWith(1);
});

it.each(["background", "reduce motion", "screen reader", "swiping", "blurred"])("does not auto-advance while %s", async (when) => {
  show();
  state.app.currentState = when === "background" ? "background" : "active";
  state.reduced = when === "reduce motion";
  state.reader = when === "screen reader";
  state.refs[1].current = when === "swiping";
  stop = state.focus!();
  if (when === "blurred") stop();
  await vi.advanceTimersByTimeAsync(12000);
  const native = state.refs[0].current as { setPage: ReturnType<typeof vi.fn> };
  expect(native.setPage).not.toHaveBeenCalled();
});
