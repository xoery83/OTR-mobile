import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { BookingContext } from "./bookingReadPresentation";
import { StayReadView } from "./StayReadView";

const actions = vi.hoisted(() => ({
  buttons: [] as { kind: string; onPress: () => void }[],
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/controls", () => ({
  UiText: ({ children }: { children?: ReactNode }) =>
    createElement("span", null, children),
}));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: (create: (palette: object) => object) => create({}),
}));
vi.mock("./DayFeedShell", () => ({ formatDayFeedVisibleDates: () => "" }));
vi.mock("./BookingReadUi", () => ({
  BookingCard: ({ children }: { children: ReactNode }) =>
    createElement("section", null, children),
  BookingGlyph: (button: (typeof actions.buttons)[number]) => {
    actions.buttons.push(button);
    return null;
  },
  BookingCommonFooter: () => null,
}));

beforeEach(() => {
  actions.buttons = [];
});

const renderStay = (context: BookingContext, map?: () => void, navigate?: () => void) =>
  renderToStaticMarkup(
    createElement(StayReadView, {
      stay: {
        id: "stay",
        title: "Test Stay",
        start: "2026-12-14",
        end: "2026-12-16",
        address: "193 Test Road",
        map,
        navigate,
      },
      role: "CHECKIN",
      context,
      sharedSections: true,
    }),
  );

it.each(["FUTURE", "UNKNOWN"] as const)("opens the map for a %s stay", (context) => {
  const map = vi.fn(),
    navigate = vi.fn();
  renderStay(context, map, navigate);
  expect(actions.buttons).toEqual([{ kind: "map", onPress: map }]);
});

it("offers directions for an actionable stay today and otherwise falls back to the map", () => {
  const map = vi.fn(),
    navigate = vi.fn();
  renderStay("TODAY", map, navigate);
  expect(actions.buttons).toEqual([{ kind: "navigate", onPress: navigate }]);
  actions.buttons = [];
  renderStay("TODAY", map);
  expect(actions.buttons).toEqual([{ kind: "map", onPress: map }]);
});

it("does not render an action without a target or for a past stay", () => {
  renderStay("UNKNOWN");
  renderStay("PAST", vi.fn(), vi.fn());
  expect(actions.buttons).toEqual([]);
});
