import { lightPalette, darkPalette } from "@/ui/palette";
import { createElement } from "react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as uiLocale from "@/ui/locale";
import {
  DayFeedIntroduction,
  formatDayFeedVisibleDates,
  DayFeedShellTitle,
  useDayFeedShellState as runShellHook,
} from "./DayFeedShell";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const state = vi.hoisted(() => ({
  nodes: [] as any[],
  texts: [] as any[],
  views: [] as any[],
  images: [] as any[],
  width: 390,
  palette: {} as any,
  values: [] as any[],
  refs: [] as any[],
  cursor: 0,
  refCursor: 0,
  effects: [] as (() => () => void)[],
  collect: true,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (fn: any) => fn,
  useRef: (initial: any) => (state.refs[state.refCursor++] ??= { current: initial }),
  useState: (initial: any) => {
    const at = state.cursor++;
    if (!(at in state.values)) state.values[at] = initial;
    return [
      state.values[at],
      (value: any) => {
        state.values[at] = typeof value === "function" ? value(state.values[at]) : value;
      },
    ];
  },
  useEffect: (fn: any) => {
    if (state.collect) state.effects.push(fn);
  },
}));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: state.width }),
  Image: (p: any) => {
    state.images.push(p);
    return null;
  },
  View: (p: any) => {
    state.views.push(p);
    return createElement("div", null, p.children);
  },
  Pressable: (p: any) => {
    state.nodes.push(p);
    return createElement("button", null, p.children);
  },
  StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => {
    state.texts.push(p);
    return createElement("span", null, p.children);
  },
}));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: (fn: any) => fn(state.palette),
  useUiTheme: () => state.palette,
  useUiAppearance: () => state.palette === darkPalette ? "dark" : "light",
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
beforeEach(() => {
  state.nodes = [];
  state.texts = [];
  state.views = [];
  state.images = [];
  state.width = 390;
  state.palette = lightPalette;
  state.values = [];
  state.refs = [];
  state.cursor = state.refCursor = 0;
  state.effects = [];
  state.collect = true;
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => vi.useRealTimers());
const a = { first: "2027-02-01", last: "2027-02-01" },
  b = { first: "2027-02-02", last: "2027-02-03" };
function renderShell(key = "account/trip/gen1", collect = false) {
  state.cursor = state.refCursor = 0;
  state.collect = collect;
  return runShellHook(key);
}
it("keeps the native title button accessible and puts only compact Trip text inside the feed", () => {
  const open = vi.fn();
  renderToStaticMarkup(
    createElement(DayFeedShellTitle, {
      label: "Actual Trip",
      openCalendarLabel: "Choose date",
      onOpenCalendar: open,
    }),
  );
  expect(state.nodes[0]).toMatchObject({
    accessibilityRole: "button",
    accessibilityLabel: "Choose date",
  });
  expect(state.nodes[0].style.minHeight).toBe(44);
  state.nodes[0].onPress();
  expect(open).toHaveBeenCalledOnce();
  const html = renderToStaticMarkup(
    createElement(DayFeedIntroduction, {
      tripName: "Actual Trip",
      rangeLabel: "Authorized range",
    }),
  );
  expect(html).toContain("Actual Trip");
  expect(html).toContain("Authorized range");
  expect(html).not.toContain("img");
});
it("settles a visible range after scrolling stops and cancels stale range timers on scope change", () => {
  let shell = renderShell(undefined, true);
  const cleanup = state.effects.splice(0).map((fn) => fn());
  shell.observeVisibleDates(a);
  expect(renderShell().visibleDates).toEqual(a);
  vi.setSystemTime(10);
  shell.observeVisibleDates(b);
  vi.advanceTimersByTime(119);
  expect(renderShell().visibleDates).toEqual(a);
  vi.advanceTimersByTime(1);
  expect(renderShell().visibleDates).toEqual(b);
  shell.observeVisibleDates({ first: "2027-02-04", last: "2027-02-04" });
  cleanup.forEach((fn) => fn());
  shell = renderShell("account/other/gen2", true);
  shell.observeVisibleDates(a);
  vi.advanceTimersByTime(200);
  expect(renderShell("account/other/gen2").visibleDates).toEqual(a);
});
it("retains hidden navigation through offset compensation and avoids per-pixel rerenders", () => {
  const shell = renderShell();
  shell.observeScroll(40, true);
  expect(renderShell().navigationVisible).toBe(false);
  const hidden = state.values[0];
  shell.observeScroll(41, true);
  expect(state.values[0]).toBe(hidden);
  shell.observeScroll(41, false);
  expect(renderShell().navigationVisible).toBe(false);
  shell.observeScroll(32, true);
  expect(renderShell().navigationVisible).toBe(true);
  shell.observeScroll(6000, false);
  expect(renderShell().navigationVisible).toBe(true);
});

it("restores navigation at a real reading stop, resets the next gesture and fences old scopes", () => {
  const shell = renderShell();
  shell.observeReadingMotion(40);
  expect(renderShell().navigationVisible).toBe(false);
  shell.observeReadingStopped();
  expect(renderShell().navigationVisible).toBe(true);
  shell.observeReadingMotion(1);
  expect(renderShell().navigationVisible).toBe(true);
  shell.observeReadingMotion(31);
  expect(renderShell().navigationVisible).toBe(false);
  const other = renderShell("account/other/gen2");
  other.observeReadingMotion(40);
  shell.observeReadingStopped();
  expect(renderShell("account/other/gen2").navigationVisible).toBe(false);
  other.observeReadingStopped();
  expect(renderShell("account/other/gen2").navigationVisible).toBe(true);
});

it("accumulates small real gestures and restores navigation on a slight non-top reversal", () => {
  const shell = renderShell();
  for (let i = 0; i < 32; i++) shell.observeReadingMotion(1);
  expect(renderShell().navigationVisible).toBe(false);
  const hidden = state.values[0];
  shell.observeReadingMotion(1);
  shell.observeReadingMotion(NaN);
  expect(state.values[0]).toBe(hidden);
  for (let i = 0; i < 8; i++) shell.observeReadingMotion(-1);
  expect(renderShell().navigationVisible).toBe(true);
  shell.observeReadingMotion(40);
  expect(renderShell().navigationVisible).toBe(false);
  expect(renderShell("account/other/gen2").navigationVisible).toBe(true);
});

it("compresses same-month and same-year ranges while retaining both years across New Year", () => {
  const compact = formatDayFeedVisibleDates({ first: "2027-02-02", last: "2027-02-03" });
  expect(compact.match(/2027/g)).toHaveLength(1);
  expect(compact.match(/Feb/g)).toHaveLength(1);
  expect(formatDayFeedVisibleDates({ first: "2026-12-31", last: "2027-01-02" })).toMatch(
    /2026.*2027/,
  );
});

it("compresses Chinese ranges even when Intl.formatRange exists", () => {
  vi.useRealTimers();
  const locale = vi.spyOn(uiLocale, "getFormatLocale").mockReturnValue("zh-Hans");
  try {
    expect(typeof Intl.DateTimeFormat.prototype.formatRange).toBe("function");
    expect(formatDayFeedVisibleDates({ first: "2027-02-03", last: "2027-02-04" })).toBe(
      "2027年2月3–4日",
    );
    expect(formatDayFeedVisibleDates({ first: "2027-02-28", last: "2027-03-02" })).toBe(
      "2027年2月28 – 3月2日",
    );
  } finally {
    locale.mockRestore();
  }
});

it("keeps compact EN/ZH date ranges on Hermes without Intl.formatRange", () => {
  vi.useRealTimers();
  const descriptor = Object.getOwnPropertyDescriptor(
    Intl.DateTimeFormat.prototype,
    "formatRange",
  );
  Object.defineProperty(Intl.DateTimeFormat.prototype, "formatRange", {
    configurable: true,
    ...descriptor,
    value: undefined,
  });
  const locale = vi.spyOn(uiLocale, "getFormatLocale").mockReturnValue("en-US");
  const range = (first: string, last: string) =>
    formatDayFeedVisibleDates({ first, last });
  try {
    expect(range("2027-02-02", "2027-02-03")).toBe("Feb 2–3, 2027");
    expect(range("2027-02-28", "2027-03-02")).toBe("Feb 28 – Mar 2, 2027");
    expect(range("2026-12-02", "2027-12-02")).toBe("Dec 2, 2026 – Dec 2, 2027");
    locale.mockReturnValue("zh-Hans");
    expect(range("2027-02-02", "2027-02-03")).toBe("2027年2月2–3日");
    expect(range("2027-02-28", "2027-03-02")).toBe("2027年2月28 – 3月2日");
    expect(range("2026-12-31", "2027-01-02")).toBe("2026年12月31日 – 2027年1月2日");
  } finally {
    if (descriptor)
      Object.defineProperty(Intl.DateTimeFormat.prototype, "formatRange", descriptor);
    else Reflect.deleteProperty(Intl.DateTimeFormat.prototype, "formatRange");
    locale.mockRestore();
  }
});

it("opens Calendar from the initial Trip date row while the floating title is blank", () => {
  const open = vi.fn();
  renderToStaticMarkup(
    createElement(DayFeedIntroduction, {
      tripName: "Japan",
      rangeLabel: "Feb 1–12, 2027",
      openCalendarLabel: "Choose date",
      onOpenCalendar: open,
    }),
  );
  const row = state.nodes.find((node) => node.accessibilityLabel === "Choose date");
  expect(row.style.minHeight).toBe(44);
  row.onPress();
  expect(open).toHaveBeenCalledOnce();
});

it("keeps an empty fidelity introduction compact and preserves the date action when present", () => {
  const props = { fidelity: true, tripName: "A short trip" };
  renderToStaticMarkup(createElement(DayFeedIntroduction, props));
  const empty = Object.assign({}, ...state.views[0].style);
  expect(empty.paddingTop + empty.paddingBottom).toBeLessThan(24);
  expect(state.nodes).toHaveLength(0);

  const onOpenCalendar = vi.fn();
  renderToStaticMarkup(
    createElement(DayFeedIntroduction, {
      ...props,
      rangeLabel: "Nov 22, 2026",
      openCalendarLabel: "Choose date",
      onOpenCalendar,
    }),
  );
  const calendar = state.nodes.find((node) => node.accessibilityLabel === "Choose date");
  expect(calendar.accessibilityValue).toEqual({ text: "Nov 22, 2026" });
  expect(Object.assign({}, ...calendar.style)).toMatchObject({
    minHeight: 44,
    maxWidth: "100%",
    backgroundColor: lightPalette.floatingSelected,
  });
  calendar.onPress();
  expect(onOpenCalendar).toHaveBeenCalledOnce();
});

it.each([lightPalette, darkPalette])("themes the expanded gradient and puts the actual destination before the range", (palette) => {
  state.palette = palette;
  const rangeLabel = "Dec 10–19, 2026 · 10 days";
  const locationSummary = "Nelson · Abel Tasman";
  const html = renderToStaticMarkup(createElement(DayFeedIntroduction, {
    fidelity: true,
    tripName: "Trip Title is owned by the native header",
    locationSummary,
    rangeLabel,
    backgroundEnd: palette.dayFuture,
    onOpenCalendar: vi.fn(),
  }));
  expect(html).toContain(locationSummary);
  expect(html.indexOf(locationSummary)).toBeLessThan(html.indexOf(rangeLabel));
  const style = Object.assign({}, ...state.views[0].style.flat());
  expect(style.experimental_backgroundImage[0].colorStops.map((stop: any) => stop.color))
    .toEqual([palette.tripIntroduction, palette.accentSurface, palette.dayFuture]);
  expect(state.texts.every((node) => node.style.color === palette.accent)).toBe(true);
  const mountains = state.views.find((node) => node.accessibilityElementsHidden);
  expect(mountains).toMatchObject({ pointerEvents: "none", accessible: false });
  expect(mountains.style.height).toBe(44);
  expect(state.images[0]).toMatchObject({ resizeMode: "stretch", accessible: false });
  const imageStyle = Object.assign({}, ...state.images[0].style);
  expect(imageStyle).toMatchObject({ width: "100%", height: 65 });
  expect(imageStyle.tintColor).toBe(palette === darkPalette ? palette.accent : undefined);
  const fade = mountains.children[1].props.style[1].experimental_backgroundImage[0].colorStops;
  expect(fade.map((stop: any) => stop.color)).toEqual([`${palette.dayFuture}00`, palette.dayFuture]);
});

it("compresses Native Chinese parts that mislabel the full date as year", () => {
  vi.useRealTimers();
  const locale = vi.spyOn(uiLocale, "getFormatLocale").mockReturnValue("zh-Hans");
  const parts = vi
    .spyOn(Intl.DateTimeFormat.prototype, "formatToParts")
    .mockImplementation(function (this: Intl.DateTimeFormat, date) {
      return [{ type: "year", value: this.format(date) }];
    });
  try {
    expect(formatDayFeedVisibleDates({ first: "2027-01-21", last: "2027-01-29" })).toBe(
      "2027年1月21–29日",
    );
    expect(formatDayFeedVisibleDates({ first: "2027-01-31", last: "2027-02-02" })).toBe(
      "2027年1月31 – 2月2日",
    );
    expect(formatDayFeedVisibleDates({ first: "2026-12-31", last: "2027-01-02" })).toBe(
      "2026年12月31日 – 2027年1月2日",
    );
    expect(formatDayFeedVisibleDates({ first: "2027-01-21", last: "2027-01-21" })).toBe(
      "2027年1月21日",
    );
  } finally {
    parts.mockRestore();
    locale.mockRestore();
  }
});

it.each([lightPalette, darkPalette])(
  "keeps the Day context readable and theme-aware with decorative content excluded",
  (palette) => {
    state.palette = palette;
    const name = "A very long bilingual Trip name · 与朋友同行的奥克兰海岸山地旅行";
    const open = vi.fn();
    const html = renderToStaticMarkup(
      createElement(DayFeedIntroduction, {
        tripName: name,
        rangeLabel: "Oct 29, 2026 – Nov 1, 2026 · 4 days",
        locationSummary: "Auckland · 奥克兰",
        onOpenCalendar: open,
        openCalendarLabel: "Calendar",
      }),
    );
    expect(html).toContain(name);
    expect(html).toContain("Auckland · 奥克兰");
    const introductionStyle = Object.assign({}, ...state.views[0].style);
    expect(introductionStyle.backgroundColor).toBe(palette.accentSurface);
    expect(introductionStyle.height).toBeUndefined();
    const decoration = state.views.find((v) => v.pointerEvents === "none");
    expect(decoration.accessible).toBe(false);
    expect(decoration.accessibilityElementsHidden).toBe(true);
    for (const text of state.texts) {
      expect(text.numberOfLines).toBeUndefined();
      expect(text.adjustsFontSizeToFit).toBeUndefined();
    }
    state.nodes[0].onPress();
    expect(open).toHaveBeenCalledOnce();
  },
);

it("keeps the expanded range and Today side by side with the complete accessible dates", () => {
  const full = "2026年11月20日 – 2027年1月2日 · 44 天";
  const label = "11月20日–1月2日 · 44 天";
  const html = renderToStaticMarkup(createElement(DayFeedIntroduction, {
    fidelity: true, tripName: "Fixture", rangeLabel: label, fullRangeLabel: full,
    todayAction: createElement("button", null, "Today"), onOpenCalendar: vi.fn(),
  }));
  expect(html).toContain("</button><button>Today</button>");
  expect(state.nodes[0].accessibilityValue.text).toBe(full);
  expect(state.texts.find(t => t.children === label)).toMatchObject({
    numberOfLines: 1, adjustsFontSizeToFit: true,
  });
  expect(state.views.some(v => v.style?.flexDirection === "row")).toBe(true);
});

it("keeps both years outside Active and compacts the date across New Year in Active", () => {
  const locale = vi.spyOn(uiLocale, "getFormatLocale").mockReturnValue("zh-Hans");
  try {
    const range = { first: "2026-12-31", last: "2027-01-02" };
    expect(formatDayFeedVisibleDates(range, "active")).toBe("12月31日–1月2日");
    expect(formatDayFeedVisibleDates(range, "numeric")).toBe("2026/12/31–2027/1/2");
    const november = { first: "2026-11-27", last: "2026-12-03" };
    expect(formatDayFeedVisibleDates(november, "active")).toBe("11月27日–12月3日");
    expect(formatDayFeedVisibleDates(november, "numeric")).toBe("2026/11/27–12/3");
    expect(formatDayFeedVisibleDates(november, "short")).toBe("11/27–12/3");
    expect(formatDayFeedVisibleDates({ first: "2026-12-15", last: "2026-12-17" }, "active")).toBe("12月15–17日");
    locale.mockReturnValue("en-US");
    expect(formatDayFeedVisibleDates(range, "active")).toBe("Dec 31–Jan 2");
  } finally {
    locale.mockRestore();
  }
});
