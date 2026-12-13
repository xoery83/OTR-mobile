import { lightPalette } from "@/ui/palette";
import { expect, it, vi } from "vitest";
import TabsLayout from "../../app/(tabs)/_layout";

const state = vi.hoisted(() => ({ pathname: "/expenses" }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => lightPalette }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/features/day-feed/TripViewContext", () => ({
  TripViewProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("expo-router", () => ({
  Tabs: Object.assign(() => null, { Screen: () => null }),
  usePathname: () => state.pathname,
}));
vi.mock("@/features/trip-search/TripSearchEntry", () => ({
  TripSearchEntry: () => null,
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/components/ExperienceBottomShell", () => ({
  ExperienceBottomShell: () => null,
}));
vi.mock("@/components/GlobalMenu", () => ({ GlobalMenu: () => null }));

it("updates only the tab bar option as navigation enters and leaves deep pages", () => {
  const visible = TabsLayout();
  expect(visible.props.initialRouteName).toBe("trip");
  expect(visible.props.screenOptions.tabBarActiveTintColor).toBe(lightPalette.accent);
  expect(visible.props.screenOptions.tabBarInactiveTintColor).toBe(
    lightPalette.textSecondary,
  );
  expect(visible.props.screenOptions.tabBarStyle).toEqual({
    backgroundColor: lightPalette.transparent,
    borderTopWidth: 0,
    position: "absolute",
  });
  state.pathname = "/expenses/review";
  const hidden = TabsLayout();
  expect(hidden.type).toBe(visible.type);
  expect(hidden.props.screenOptions.tabBarStyle).toEqual({ display: "none" });
  state.pathname = "/expenses/journey/j1";
  expect(TabsLayout().props.screenOptions.tabBarStyle).toEqual(
    visible.props.screenOptions.tabBarStyle,
  );
  expect(
    hidden.props.tabBar({ state: { index: 0, routes: [{ name: "capture" }] } }).props
      .visible,
  ).toBe(false);
  expect(
    TabsLayout().props.tabBar({ state: { index: 0, routes: [{ name: "capture" }] } })
      .props.pathname,
  ).toBe("/expenses/journey/j1");
});

it("renders My Trips with its own parameters while the outgoing Trip is still globally active", () => {
  state.pathname = "/trip-home";
  const tabBar = TabsLayout().props.tabBar;
  const shell = tabBar({
    state: {
      index: 1,
      routes: [
        { name: "index" },
        {
          name: "trip",
          params: { tripId: "outgoing", view: "home" },
          state: {
            index: 0,
            routes: [{ name: "index" }],
          },
        },
      ],
    },
  });
  expect(shell.props).toEqual({ visible: true, pathname: "/trip", routeParams: {} });
});

it.each([{ view: "trips" }, { view: "create" }, { tripId: "workspace", view: "day" }])(
  "keeps the Trip tab shell in step with its focused child (%j)",
  (params) => {
    state.pathname = "/trip";
    const tabBar = TabsLayout().props.tabBar;
    const shell = tabBar({
      state: {
        index: 0,
        routes: [
          {
            name: "trip",
            state: {
              index: 1,
              routes: [
                { name: "index", params: { tripId: "other", view: "home" } },
                { name: "index", params },
              ],
            },
          },
        ],
      },
    });
    expect(shell.props.routeParams).toEqual(params);
  },
);

it("keeps the shell hidden for a detail above My Trips", () => {
  state.pathname = "/search";
  const shell = TabsLayout().props.tabBar({
    state: { index: 0, routes: [{ name: "trip" }] },
  });
  expect(shell.props).toEqual({ visible: false, pathname: "/trip", routeParams: {} });
});
