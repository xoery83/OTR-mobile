import type {
  NavigationContainerRef,
  NavigationState,
  ParamListBase,
  PartialState,
} from "expo-router/react-navigation";

// Route identity is navigation intent, never Trip read/write authority.
export function isExplicitTripDay(params: {
  view?: unknown;
  tripId?: unknown;
  date?: unknown;
  zone?: unknown;
}) {
  return (
    params.view === "day" ||
    [params.tripId, params.date, params.zone].every(
      (v) => typeof v === "string" && v.length > 0,
    )
  );
}
export function isTripWorkspacePath(pathname: string) {
  return pathname === "/trip" || pathname === "/trip-home" || pathname === "/trip-day";
}

type ShellRoute =
  | NavigationState["routes"][number]
  | PartialState<NavigationState>["routes"][number];
type ShellState = {
  key?: string;
  index?: number;
  routeNames?: string[];
  routes: readonly ShellRoute[];
};

const myTripsParams = { view: "trips" };

export function resetAccountTripStack(
  navigation: Pick<NavigationContainerRef<ParamListBase>, "getRootState" | "dispatch">,
  showSignIn = false,
) {
  const stack = findTripShellNavigator(navigation.getRootState());
  if (!stack?.key) return;
  const trips = { name: "(tabs)", params: { screen: "trip", params: myTripsParams } };
  const routes = showSignIn ? [trips, { name: "foundation" }] : [trips];
  // The Expo Router container wraps the application's Stack in its own root.
  navigation.dispatch({
    type: "RESET",
    payload: { index: routes.length - 1, routes },
    target: stack.key,
  });
}

function routeParams(params: object | undefined) {
  return params as Readonly<Record<string, unknown>> | undefined;
}

export function findTripShellNavigator(state?: ShellState): ShellState | undefined {
  if (state?.routeNames?.includes("(tabs)") || state?.routes.some(({ name }) => name === "(tabs)")) return state;
  const route = focused(state);
  return route?.state ? findTripShellNavigator(route.state) : undefined;
}

function focused(state?: ShellState) {
  return state?.routes[state.index ?? state.routes.length - 1];
}

export function hasTripQuickAddParent(state: ShellState | undefined, tripId: string) {
  if (!state) return false;
  const index = state.index ?? state.routes.length - 1;
  const parent = state.routes[index - 1];
  return (
    state.routes[index]?.name === "trip-item-expense" &&
    (parent?.name === "trip-home" || parent?.name === "trip-day") &&
    routeParams(parent.params)?.tripId === tripId
  );
}

export function isTripSectionPath(pathname: string) {
  return (
    pathname === "/trip-day" ||
    pathname === "/expenses" ||
    /^\/expenses\/journey\/[^/]+$/.test(pathname) ||
    pathname === "/updates" ||
    pathname === "/trip-photos"
  );
}

// A direct entry has the same parents as a tap. Keep the existing My Trips and
// Home instances so that a native pop restores their actual scroll and state.
export function tripShellBackStack(state: ShellState): ShellRoute[] | undefined {
  const top = focused(state);
  if (!top) return;
  const child = focused(top.state);
  const legacyTrip = top.name === "(tabs)" && child?.name === "trip";
  const tabTrip = legacyTrip ? focused(child.state) : undefined;
  const params = routeParams(legacyTrip ? tabTrip?.params ?? child.params : top.params);
  const claimedTrip = params?.view !== "trips" && params?.view !== "create";
  const legacyDay = (top.name === "trip-home" || legacyTrip) && params?.view === "day";
  const homeEntry = (top.name === "trip-home" || legacyTrip) && !legacyDay;
  const nestedParams = routeParams((params?.params ?? child?.params) as object | undefined);
  const ledgerPage = child?.name ?? params?.screen ?? "index";
  const ledgerEntry =
    top.name === "expenses" &&
    (ledgerPage === "index" || ledgerPage === "journey/[journeyId]");
  const tripId =
    (top.name === "trip-home" || top.name === "trip-day" || top.name === "updates" ||
      top.name === "trip-photos" || legacyTrip) && claimedTrip
      ? params?.tripId ?? nestedParams?.tripId
      : ledgerEntry
        ? params?.journeyId ?? nestedParams?.journeyId
        : undefined;
  if (typeof tripId !== "string" || !tripId) return;

  const tabs = state.routes.find((route) => route.name === "(tabs)");
  const currentTab = focused(tabs?.state);
  const tabParams = routeParams(tabs?.params);
  const myTrips = currentTab
    ? currentTab.name === "trip" && !legacyTrip &&
      !routeParams(focused(currentTab.state)?.params ?? currentTab.params)?.tripId &&
      routeParams(focused(currentTab.state)?.params ?? currentTab.params)?.view !== "create"
    : tabParams?.screen === "trip" &&
      (tabParams.params as { view?: string } | undefined)?.view === "trips";
  const tripsState = tabs?.state;
  const tripTabIndex = tripsState?.routes.findIndex((route) => route.name === "trip") ?? -1;
  const root: ShellRoute = myTrips && tabs
    ? tabs
    : {
        ...tabs,
        name: "(tabs)",
        params: { screen: "trip", params: myTripsParams },
        state: tripsState && tripTabIndex >= 0
          ? {
              ...tripsState,
              stale: true,
              index: tripTabIndex,
              routes: tripsState.routes.map((route, index) =>
                index === tripTabIndex
                  ? {
                      ...route,
                      params: { screen: "index", params: myTripsParams },
                      state: route.state
                        ? {
                            ...route.state,
                            stale: true,
                            routes: route.state.routes.map((page) =>
                              page.name === "index" ? { ...page, params: myTripsParams } : page,
                            ) as PartialState<NavigationState>["routes"],
                          }
                        : undefined,
                    }
                  : route,
              ) as PartialState<NavigationState>["routes"],
            }
          : undefined,
      };
  const home = homeEntry
    ? legacyTrip ? { name: "trip-home", params } : top
    : state.routes.slice(0, state.index ?? state.routes.length - 1).reverse().find((route) =>
        route.name === "trip-home" &&
        routeParams(route.params)?.view !== "day" &&
        routeParams(route.params)?.tripId === tripId,
      ) ?? { name: "trip-home", params: { tripId, view: "home" } };
  const section = legacyDay ? { name: "trip-day", params } : top;
  const routes = homeEntry ? [root, home] : [root, home, section];
  if (
    routes.length === state.routes.length &&
    routes.every((route, index) => route === state.routes[index])
  ) return;
  return routes;
}
