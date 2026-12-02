import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
// Exercise the router actually bundled by the installed Expo version.
import {
  StackRouter,
  StackActions,
} from "expo-router/build/react-navigation/routers/StackRouter";
import { getStateFromPath } from "expo-router/build/react-navigation/core/getStateFromPath";
import type { NavigatorScreenParams } from "expo-router/react-navigation";
import RootLayout from "../../../app/_layout";
import LedgerLayout, { unstable_settings as ledgerSettings } from "../../../app/expenses/_layout";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};

const startup = vi.hoisted(() => ({ ready: true }));
// Route registration is checked after startup; the pending state is tested below.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) =>
      react.useState(initial === false ? startup.ready : initial),
  };
});

const screens = vi.hoisted(
  () => [] as { name: string; options?: Record<string, unknown> }[],
);
vi.mock("expo-router", async () => {
  const { Fragment, createElement } = await import("react");
  const content = ({ children }: { children: ReactNode }) =>
    createElement(Fragment, null, children);
  return {
    Stack: Object.assign(content, {
      Protected: ({ guard, children }: { guard: boolean; children: ReactNode }) =>
        guard ? content({ children }) : null,
      Screen: (props: (typeof screens)[number]) => {
        screens.push(props);
        return null;
      },
    }),
    ThemeProvider: content,
    DarkTheme: { colors: {} },
    DefaultTheme: { colors: {} },
    useNavigationContainerRef: () => ({}),
    usePathname: () => "/expenses",
  };
});
vi.mock("@/components/TripSectionFrame", () => ({
  TripSectionFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("expo-router/react-navigation", () => ({
  CommonActions: { reset: vi.fn() },
}));
vi.mock("react-native", () => ({ useColorScheme: () => "light" }));
vi.mock("@tanstack/react-query", () => ({
  QueryClient: class {},
  QueryClientProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./TripViewContext", () => ({
  TripViewProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./tripMetadataSheet", () => ({ hostedTripMetadataEnabled: true }));
vi.mock("@/features/ledger/ledgerCurrencySheet", () => ({ hostedLedgerCurrencySheetEnabled: true }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/native/uiLocalePreference", () => ({ hydrateUiLocale: vi.fn() }));
vi.mock("@/native/uiAppearancePreference", () => ({ hydrateUiAppearance: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({ readCommittedLocalPrincipal: vi.fn() }));
vi.mock("@/data/bootstrap/bootstrapApplication", () => ({
  bootstrapApplication: vi.fn(),
}));
vi.mock("@/data/bootstrap/defaultBootstrapDependencies", () => ({
  defaultBootstrapDependencies: {},
  subscribeOperationalSyncLifecycle: vi.fn(),
}));
beforeEach(() => {
  startup.ready = true;
  screens.length = 0;
  vi.stubGlobal("__DEV__", false);
});

it("keeps native parent-Stack history and exact Trip context when Currency goes Back", () => {
  renderToStaticMarkup(createElement(RootLayout));
  const options = {
    routeNames: screens.map(({ name }) => name),
    routeParamList: {},
    routeGetIdList: {},
  };
  const registered = screens.find(({ name }) => name === "trip-currency");
  expect(registered?.options?.headerShown).toBe(true);
  expect(registered?.options?.headerBackVisible).not.toBe(false);
  const router = StackRouter({ initialRouteName: "(tabs)" });
  let state = router.getInitialState(options);
  const dispatch = (action: Parameters<typeof router.getStateForAction>[1]) => {
    const next = router.getStateForAction(state, action, options);
    if (!next || next.stale !== false) throw new Error("Expected a complete Stack state");
    state = next;
  };
  dispatch(
    StackActions.push("trip-home", {
      tripId: "qa-trip",
      view: "home",
      date: "2026-12-30",
    }),
  );
  const original = state.routes[state.index];
  dispatch(StackActions.push("trip-currency", { journeyId: "qa-trip" }));
  const settings = state.routes[state.index];
  expect(settings.params).toEqual({ journeyId: "qa-trip" });
  dispatch(StackActions.push("ledger-currency-picker", { invocation: "qa-selection" }));
  const picker = state.routes[state.index];
  dispatch({ type: "GO_BACK", target: state.key, source: picker.key });
  expect(state.routes[state.index]).toEqual(settings);
  dispatch({ type: "GO_BACK" });
  expect(state.routes[state.index]).toEqual(original);
  expect(state.routes).toHaveLength(2);
});

it("reproduces a settings-only nested Ledger stack having no native Back target", () => {
  renderToStaticMarkup(createElement(LedgerLayout));
  const options = {
    routeNames: screens.map(({ name }) => name),
    routeParamList: {},
    routeGetIdList: {},
  };
  const router = StackRouter({});
  const nested = router.getRehydratedState(
    { stale: true, routes: [{ name: "settings", params: { journeyId: "qa-trip" } }] },
    options,
  );
  expect(nested.index).toBe(0);
  expect(router.getStateForAction(nested, { type: "GO_BACK" }, options)).toBeNull();
});

it.each([
  ["/expenses/expense/expense-1", "expense/[id]", { id: "expense-1" }],
  ["/expenses/new?expenseId=expense-1", "new", { expenseId: "expense-1" }],
])("gives the cold Ledger link %s a native Back target", (path, name, params) => {
  renderToStaticMarkup(createElement(LedgerLayout));
  const state = getStateFromPath<{
    expenses: NavigatorScreenParams<{
      index: undefined;
      "expense/[id]": { id: string };
      new: { expenseId: string };
    }>;
  }>(path, {
    screens: {
      expenses: {
        path: "expenses",
        ...ledgerSettings,
        screens: { index: "", "expense/[id]": "expense/:id", new: "new" },
      },
    },
  });
  const nested = state?.routes[0]?.state;
  if (!nested) throw new Error("Expected a nested Ledger link");
  const options = {
    routeNames: screens.map(({ name }) => name),
    routeParamList: {},
    routeGetIdList: {},
  };
  const router = StackRouter({});
  const hydrated = router.getRehydratedState(
    { stale: true, routes: nested.routes, index: nested.index },
    options,
  );
  expect(hydrated.routes[hydrated.index]).toMatchObject({ name, params });
  const previous = router.getStateForAction(hydrated, { type: "GO_BACK" }, options);
  expect(previous?.routes.map(({ name }) => name)).toEqual(["index"]);
});

it("does not mount Trip consumers before principal and database startup completes", () => {
  startup.ready = false;
  expect(renderToStaticMarkup(createElement(RootLayout))).toBe("");
  expect(screens).toEqual([]);
});
