import { createElement } from "react";
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import { DayReadSkeleton } from "./DayReadSkeleton";
import { MyTripsListSkeleton } from "./MyTripsListSkeleton";
import { darkPalette, lightPalette } from "@/ui/palette";
const state = vi.hoisted(() => ({ colors: {} as any, nodes: [] as any[] }));
vi.mock("react-native", () => ({
  View: (p: any) => {
    state.nodes.push(p);
    return createElement("div", null, p.children);
  },
  StyleSheet: { create: (s: any) => s },
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: (fn: any) => fn(state.colors) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
it.each([
  ["detail", lightPalette],
  ["detail", darkPalette],
  ["feed", lightPalette],
  ["feed", darkPalette],
] as const)(
  "uses semantic bars, one accessible loading status and no fake actions in the %s layout",
  (layout, colors) => {
    state.colors = colors;
    state.nodes = [];
    renderToStaticMarkup(createElement(DayReadSkeleton, { layout }));
    const root = state.nodes.find((n) => n.testID === `day-${layout}-skeleton`);
    expect(state.nodes.filter((n) => n.accessibilityRole === "progressbar")).toHaveLength(
      1,
    );
    expect(root).toMatchObject({
      accessible: true,
      accessibilityRole: "progressbar",
      accessibilityState: { busy: true },
      accessibilityLabel: "dayFeed.loading",
    });
    expect(state.nodes.filter((n) => n.onPress)).toHaveLength(0);
    expect(
      state.nodes.some(
        (n) =>
          Array.isArray(n.style) &&
          n.style.some((s: any) => s?.backgroundColor === colors.controlTrack),
      ),
    ).toBe(true);
  },
);

it.each([lightPalette, darkPalette])(
  "renders two noninteractive list placeholders before local data",
  (colors) => {
    state.colors = colors;
    state.nodes = [];
    const html = renderToStaticMarkup(createElement(MyTripsListSkeleton));
    expect(state.nodes.some((n) => n.testID === "my-trips-list-skeleton")).toBe(true);
    expect(state.nodes.filter((n) => n.testID === "day-widget-skeleton")).toHaveLength(2);
    expect(state.nodes.some((n) => n.onPress)).toBe(false);
    expect(html).not.toContain("dayFeed.loading");
  },
);
