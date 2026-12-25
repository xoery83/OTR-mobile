import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { TripHomeWidgetHost } from "./TripHomeWidgetHost";
import { TripHomeFrame } from "./TripHomeFrame";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
const state = vi.hoisted(() => ({
  window: { width: 402, height: 874, fontScale: 1 },
  values: [] as any[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
  effects: [] as (() => void)[],
  nodes: [] as any[],
  scrollTo: vi.fn(),
}));
const nativePager = { scrollTo: state.scrollTo };
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: any) => {
    const at = state.cursor++;
    if (!(at in state.values)) state.values[at] = initial;
    return [
      state.values[at],
      (value: any) =>
        (state.values[at] =
          typeof value === "function" ? value(state.values[at]) : value),
    ];
  },
  useRef: (initial: unknown) => {
    const at = state.refCursor++;
    return (state.refs[at] ??= { current: initial });
  },
  useLayoutEffect: (fn: () => void) => state.effects.push(fn),
}));
vi.mock("react-native", () => ({
  Pressable: (p: any) => {
    state.nodes.push(p);
    return createElement("button", { disabled: p.disabled }, p.children);
  },
  View: (p: any) => {
    state.nodes.push(p);
    return createElement("div", null, p.children);
  },
  ScrollView: (p: any) => {
    if (p.ref) p.ref.current = nativePager;
    state.nodes.push(p);
    return createElement("div", null, p.children);
  },
  useWindowDimensions: () => state.window,
  StyleSheet: { create: (s: any) => s },
}));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) =>
    createElement(
      "span",
      { role: p.accessibilityRole === "header" ? "heading" : undefined },
      p.children,
    ),
  UiButton: (p: any) => {
    state.nodes.push(p);
    return createElement("button", null, p.label);
  },
}));
vi.mock("@/ui/forms", () => ({
  UiChoiceChip: (p: any) => {
    state.nodes.push(p);
    return createElement("button", { "aria-pressed": p.selected }, p.label);
  },
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: (create: any) => create({}) }));
vi.mock("@/ui/locale", () => ({
  formatUiNumber: String,
  t: (key: string, params?: { title: string; count: string }) =>
    key === "tripHome.widgetCount" ? `${params?.title} · ${params?.count}` : key,
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@/features/day-feed/TripCoverVisual", () => ({
  TripCoverVisual: (p: any) => {
    state.nodes.push({ ...p, isHero: true });
    return createElement("div", { "data-hero": true }, p.children);
  },
}));
beforeEach(() => {
  state.window = { width: 402, height: 874, fontScale: 1 };
  state.values = [];
  state.cursor = 0;
  state.refs = [];
  state.refCursor = 0;
  state.effects = [];
  state.nodes = [];
  state.scrollTo.mockClear();
});
const render = (widgets: any[]) => {
  state.cursor = 0;
  state.refCursor = 0;
  state.effects = [];
  state.nodes = [];
  const html = renderToStaticMarkup(createElement(TripHomeWidgetHost, { widgets }));
  state.effects.forEach((fn) => fn());
  return html;
};
it("omits the host when no widget qualifies", () => {
  expect(render([])).toBe("");
  expect(state.nodes.some((node) => node.onPress)).toBe(false);
  expect(state.scrollTo).not.toHaveBeenCalled();
});
it("renders one widget directly without a selector or a pager", () => {
  const html = render([{ id: "only", title: "Only widget", content: "Actual content" }]);
  expect(html).toContain("Actual content");
  expect(html).not.toContain("Only widget");
  expect(state.nodes.some((p) => p.pagingEnabled || p.horizontal)).toBe(false);
  expect(state.nodes[0].style.minHeight).toBeUndefined();
});
it("positions a selected tab immediately and avoids echoing native swipe completion", () => {
  const pages = [
    { id: "a", title: "First", content: "Content A" },
    { id: "b", title: "Second", content: "Content B" },
  ];
  const pager = () => state.nodes.find((p) => p.pagingEnabled);
  render(pages);
  pager().onLayout({ nativeEvent: { layout: { width: 380 } } });
  render(pages);
  state.scrollTo.mockClear();

  state.nodes.find((p) => p.label === "Second").onPress();
  expect(state.scrollTo).toHaveBeenCalledExactlyOnceWith({ x: 380, animated: false });
  render(pages);
  expect(state.scrollTo).toHaveBeenCalledTimes(1);
  expect(state.nodes.find((p) => p.label === "Second").selected).toBe(true);

  pager().onLayout({ nativeEvent: { layout: { width: 640 } } });
  render(pages);
  expect(state.scrollTo).toHaveBeenLastCalledWith({ x: 640, animated: false });

  state.scrollTo.mockClear();
  pager().onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 0 } } });
  render(pages);
  expect(state.nodes.find((p) => p.label === "First").selected).toBe(true);
  expect(state.scrollTo).not.toHaveBeenCalled();
});

it("only mounts the selected content before the viewport has a measured width", () => {
  const pages = [
    { id: "a", title: "First", content: "Actual selected content" },
    { id: "b", title: "Second", content: "Actual unselected content" },
  ];
  const initial = render(pages);
  expect(initial).toContain("Actual selected content");
  expect(initial).not.toContain("Actual unselected content");

  state.nodes
    .find((p) => p.pagingEnabled)
    .onLayout({ nativeEvent: { layout: { width: 380 } } });
  const measured = render(pages);
  expect(measured).toContain("Actual selected content");
  expect(measured).toContain("Actual unselected content");
});

it("keeps named tag selection synchronized with manual swipe and stable qualified IDs", () => {
  const pages = [
    { id: "a", title: "Approved A", content: "Content A" },
    { id: "b", title: "Approved B", content: "Content B" },
  ];
  render(pages);
  state.nodes
    .find((p) => p.onLayout)
    ?.onLayout({ nativeEvent: { layout: { width: 380 } } });
  render(pages);
  state.nodes.find((p) => p.label === "Approved B").onPress();
  render(pages);
  expect(state.nodes.find((p) => p.label === "Approved B").selected).toBe(true);
  expect(state.nodes.find((p) => p.label === "Approved B").compact).toBe(true);
  expect(state.scrollTo).toHaveBeenLastCalledWith({ x: 380, animated: false });
  state.nodes
    .find((p) => p.onMomentumScrollEnd)
    .onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 0 } } });
  render(pages);
  expect(state.nodes.find((p) => p.label === "Approved A").selected).toBe(true);
  render([...pages].reverse());
  expect(state.nodes.find((p) => p.label === "Approved A").selected).toBe(true);
  render([pages[1]]);
  expect(state.nodes.some((p) => p.label)).toBe(false);
  render(pages);
  expect(state.nodes.find((p) => p.label === "Approved B").selected).toBe(true);
});
it("updates a badge and appends new eligible tabs without interrupting the selected widget", () => {
  const pages = [
    { id: "today", title: "Today", content: "Itinerary" },
    { id: "imports", title: "Imports", content: "Local files" },
  ];
  render(pages);
  state.nodes.find(p => p.label === "Today").onPress();
  render([{ ...pages[1], badge: 2 }, { id: "members", title: "Members", content: "Roster" }, pages[0]]);
  expect(state.nodes.flatMap(node => node.label ?? [])).toEqual(["Today", "Imports · 2", "Members"]);
  expect(state.nodes.find(p => p.label === "Today").selected).toBe(true);
});

it("fits each selected page to its natural height and remeasures after width or text changes", () => {
  const pages = [
    { id: "rich", title: "Preparation", content: "Rich real content" },
    { id: "short", title: "Spending", content: "One expense" },
  ];
  const pager = () => state.nodes.find((p) => p.pagingEnabled);
  const page = (index: number) =>
    state.nodes.filter((p) => p.importantForAccessibility)[index];
  const height = () => pager().style.find((s: any) => s?.height !== undefined)?.height;
  render(pages);
  pager().onLayout({ nativeEvent: { layout: { width: 380 } } });
  render(pages);
  page(0).onLayout({ nativeEvent: { layout: { height: 610 } } });
  page(1).onLayout({ nativeEvent: { layout: { height: 210 } } });
  render(pages);
  expect(height()).toBe(610);
  expect(page(0).accessibilityElementsHidden).toBe(false);
  expect(page(1).accessibilityElementsHidden).toBe(true);
  state.nodes.find((p) => p.label === "Spending").onPress();
  render(pages);
  expect(height()).toBe(210);
  page(1).onLayout({ nativeEvent: { layout: { height: 245 } } });
  render(pages);
  expect(height()).toBe(245);
  state.window.fontScale = 2;
  render(pages);
  expect(height()).toBeUndefined();
  page(1).onLayout({ nativeEvent: { layout: { height: 410 } } });
  render(pages);
  expect(height()).toBe(410);
  pager().onLayout({ nativeEvent: { layout: { width: 640 } } });
  render(pages);
  expect(height()).toBeUndefined();
  page(1).onLayout({ nativeEvent: { layout: { height: 300 } } });
  render(pages);
  expect(height()).toBe(300);
  pager().onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 0 } } });
  render(pages);
  expect(state.nodes.find((p) => p.label === "Preparation").selected).toBe(true);
  expect(height()).toBeUndefined();
});
it("renders truthful hero metadata and only actual supplied module/edit capabilities", () => {
  const html = renderToStaticMarkup(
    createElement(TripHomeFrame, {
      title: "Known Trip",
      metadata: ["Known date"],
      cover: { uri: "offline" },
    }),
  );
  expect(html).toContain("Known Trip");
  expect(html).toContain("Known date");
  expect(html).not.toContain("tripHome.edit");
  expect(html).not.toContain("tripHome.tools");
});

it("keeps one full-bleed identity with untruncated metadata under enlargement and rotation", () => {
  for (const window of [
    { width: 402, height: 874, fontScale: 1 },
    { width: 402, height: 874, fontScale: 2.143 },
    { width: 874, height: 402, fontScale: 2.143 },
    { width: 375, height: 667, fontScale: 1 },
  ]) {
    state.window = window;
    state.cursor = 0;
    state.values = [];
    state.nodes = [];
    const html = renderToStaticMarkup(
      createElement(TripHomeFrame, {
        title: "Long authorized Trip identity",
        metadata: ["Known full destination", "Known date range"],
        cover: { uri: "offline" },
        modules: createElement("span", null, "Actual local Photos"),
      }),
    );
    const hero = state.nodes.find((p) => p.isHero);
    const geometry = hero.style[1];
    expect(geometry.width).toBe(window.width);
    expect(geometry.minHeight).toBeCloseTo(window.height * 0.32);
    expect(geometry.height).toBeUndefined();
    expect(html.match(/Long authorized Trip identity/g)).toHaveLength(1);
    expect(html).toContain("Known full destination");
    expect(html).toContain("Known date range");
    expect(html).toContain("Actual local Photos");
    expect(html).not.toContain("tripHome.edit");
  }
});

it("uses the supplied Editor for Hero text identity and never invents an editing capability", () => {
  const edit = vi.fn();
  renderToStaticMarkup(
    createElement(TripHomeFrame, {
      title: "Trip",
      metadata: ["Auckland"],
      cover: 1,
      onEdit: edit,
    }),
  );
  const target = state.nodes.find(
    (n) =>
      n.accessibilityRole === "button" &&
      n.accessibilityLabel === "tripHome.edit: Trip, Auckland",
  );
  expect(target.disabled).toBe(false);
  target.onPress();
  expect(edit).toHaveBeenCalledOnce();
});

it("separates image and metadata actions into sibling hit regions", () => {
  const edit = vi.fn(),
    chooseCover = vi.fn();
  const html = renderToStaticMarkup(
    createElement(TripHomeFrame, {
      title: "Trip",
      metadata: ["Auckland"],
      cover: 1,
      onEdit: edit,
      canChooseCover: true,
      onChooseCover: chooseCover,
    }),
  );
  const image = state.nodes.find((n) => n.accessibilityLabel === "myTrips.chooseCover");
  const identity = state.nodes.find(
    (n) => n.accessibilityLabel === "tripHome.edit: Trip, Auckland",
  );
  expect(image.disabled).toBe(false);
  expect(image.children).toBeUndefined();
  expect(html).not.toMatch(/<button[^>]*>[^<]*<button/);
  image.onPress();
  expect(chooseCover).toHaveBeenCalledOnce();
  expect(edit).not.toHaveBeenCalled();
  identity.onPress();
  expect(edit).toHaveBeenCalledOnce();
  expect(chooseCover).toHaveBeenCalledOnce();
});
it("allows independent cover capability without inventing metadata authority", () => {
  const chooseCover = vi.fn();
  const html = renderToStaticMarkup(
    createElement(TripHomeFrame, {
      title: "Member Trip",
      metadata: [],
      cover: 1,
      canChooseCover: true,
      onChooseCover: chooseCover,
    }),
  );
  const image = state.nodes.find((n) => n.accessibilityLabel === "myTrips.chooseCover");
  image.onPress();
  expect(chooseCover).toHaveBeenCalledOnce();
  expect(html).not.toContain("tripHome.edit");
});
it("does not enable cover merely because a callback was provided", () => {
  renderToStaticMarkup(
    createElement(TripHomeFrame, {
      title: "Trip",
      metadata: [],
      cover: 1,
      onChooseCover: vi.fn(),
    }),
  );
  expect(state.nodes.some((n) => n.accessibilityLabel === "myTrips.chooseCover")).toBe(
    false,
  );
});

it("keeps the known hero in place and swaps the workspace skeleton for the widget batch", () => {
  const cover = { uri: "retained-photo" };
  const renderFrame = (widgetsReady: boolean) => {
    state.cursor = 0;
    state.nodes = [];
    return renderToStaticMarkup(createElement(TripHomeFrame, {
      title: "Known Trip", tripId: "trip", metadata: [], cover,
      assembleFirstFrame: true, widgetsReady,
      widgets: [{ id: "main", title: "Card", content: "Verified contents" }],
    }));
  };
  const loading = renderFrame(false);
  expect(loading).toContain("Known Trip");
  expect(loading).not.toContain("dayFeed.loading");
  expect(state.nodes).toContainEqual(expect.objectContaining({
    accessibilityRole: "progressbar",
    accessibilityLabel: "dayFeed.loading",
    accessibilityState: { busy: true },
  }));
  expect(loading).not.toContain("Verified contents");
  const ready = renderFrame(true);
  expect(ready).toContain("Known Trip");
  expect(ready).toContain("Verified contents");
  expect(ready).not.toContain("dayFeed.loading");
  expect(state.nodes.some(node => node.accessibilityRole === "progressbar")).toBe(false);
  expect(renderFrame(false)).toContain("Verified contents");
});
