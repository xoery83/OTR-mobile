import { expect, it } from "vitest";
import { findTripShellNavigator, hasTripQuickAddParent, isExplicitTripDay, isTripWorkspacePath, tripShellBackStack } from "./tripShellNavigation";
it("cold and warm root entry stays My Trips unless a Day intent is explicit", () => {
  for (const params of [{}, { tripId: "a" }, { view: "home" }, { view: "trips" }])
    expect(isExplicitTripDay(params)).toBe(false);
  expect(isExplicitTripDay({ view: "day" })).toBe(true);
  expect(
    isExplicitTripDay({ tripId: "a", date: "2026-10-16", zone: "Pacific/Auckland" }),
  ).toBe(true);
  expect(isExplicitTripDay({ tripId: "a", date: "2026-10-16" })).toBe(false);
});
it("native Home and legacy Trip route share shell semantics", () => {
  expect(isTripWorkspacePath("/trip-home")).toBe(true);
  expect(isTripWorkspacePath("/trip")).toBe(true);
  expect(isTripWorkspacePath("/trip-validation")).toBe(false);
});

const trips = {
  name: "(tabs)",
  key: "tabs",
  state: { index: 0, routes: [{ name: "trip", key: "list", params: { view: "trips" } }] },
};
const home = { name: "trip-home", key: "home-a", params: { tripId: "a", view: "home" } };
const sections = [
  { name: "trip-day", params: { tripId: "a", date: "2026-12-02", zone: "" } },
  { name: "expenses", state: { routes: [{ name: "index", params: { journeyId: "a" } }] } },
  { name: "updates", params: { screen: "index", params: { tripId: "a" } } },
  { name: "trip-photos", params: { tripId: "a" } },
];

it.each(sections)("keeps only one native child when switching to $name", (section) => {
  const routes = tripShellBackStack({ routes: [trips, home, sections[0], section] })!;
  expect(routes[0]).toBe(trips);
  expect(routes[1]).toBe(home);
  expect(routes[2]).toBe(section);
  expect(tripShellBackStack({ routes })).toBeUndefined();
});

it("reconstructs My Trips and the same Home on a cold link without a retained parent", () => {
  const routes = tripShellBackStack({ routes: [sections[0]] })!;
  expect(routes).toEqual([
    { name: "(tabs)", params: { screen: "trip", params: { view: "trips" } } },
    { name: "trip-home", params: { tripId: "a", view: "home" } },
    sections[0],
  ]);
  expect(tripShellBackStack({ routes })).toBeUndefined();
});

it("retains the legacy Day link date and uses a native parent Home when it was opened above a detail", () => {
  const legacyDay = { name: "trip-home", params: { tripId: "a", view: "day", date: "2026-12-02" } };
  const state = { routes: [trips, { name: "p1-detail", key: "detail" }, legacyDay] };
  const routes = tripShellBackStack(state)!;
  expect(routes[0]).toBe(trips);
  expect(routes[1]).toMatchObject({ name: "trip-home", params: { tripId: "a", view: "home" } });
  expect(routes[2]).toEqual({ name: "trip-day", params: legacyDay.params });
});

it("keeps unrelated global, detail, and sheet navigation in its owning history", () => {
  for (const route of [
    { name: "updates" },
    { name: "documents", params: { tripId: "a" } },
    { name: "documents", params: { tripId: "a", fromTripHome: "1", scope: "TRIP" } },
    { name: "expenses", state: { routes: [{ name: "new", params: { journeyId: "a" } }] } },
    { name: "trip-photos-sheet", params: { tripId: "a" } },
    { name: "p1-detail", params: { tripId: "a" } },
  ]) {
    expect(tripShellBackStack({ routes: [trips, home, route] })).toBeUndefined();
  }
});

it.each([
    { name: "expenses", params: { screen: "new", params: { journeyId: "a" } } },
    { name: "expenses", params: { screen: "expense/[id]", params: { id: "receipt", journeyId: "a" } } },
])("leaves a direct Ledger detail or editor on its own stack before the child mounts", (ledger) => {
  expect(tripShellBackStack({ routes: [trips, ledger] })).toBeUndefined();
});

it("finds the primary stack inside Expo Router's outer slot", () => {
  const inner = { routes: [trips, home, sections[0]] };
  expect(findTripShellNavigator({ routes: [{ name: "__root", state: inner }] })).toBe(inner);
});

it("native Stack POP walks the two retained keys after repeated section replacements", async () => {
  const { StackActions, StackRouter } = await import("expo-router/build/react-navigation/routers/StackRouter");
  const options = {
    routeNames: ["(tabs)", "trip-home", "documents", ...sections.map(({ name }) => name)],
    routeParamList: {},
    routeGetIdList: {},
  };
  const router = StackRouter({ initialRouteName: "(tabs)" });
  let state = router.getInitialState(options);
  function dispatch(action: Parameters<typeof router.getStateForAction>[1]) {
    const next = router.getStateForAction(state, action, options);
    if (next?.stale !== false) throw new Error("Expected rehydrated native Stack state");
    state = next;
  }
  const tripsKey = state.routes[0].key;
  dispatch(StackActions.push("trip-home", home.params));
  const homeKey = state.routes[1].key;
  dispatch(StackActions.push("trip-day", sections[0].params));
  dispatch(StackActions.replace("expenses", { journeyId: "a" }));
  dispatch(StackActions.replace("updates", { tripId: "a" }));
  const updatesKey = state.routes[state.index].key;
  dispatch(StackActions.push("documents", { tripId: "a", fromTripHome: "1" }));
  expect(state.routes.map(({ name }) => name)).toEqual(["(tabs)", "trip-home", "updates", "documents"]);
  expect(tripShellBackStack(state)).toBeUndefined();
  dispatch(StackActions.pop());
  expect(state.routes[state.index].key).toBe(updatesKey);
  dispatch(StackActions.pop());
  expect(state.routes[state.index].key).toBe(homeKey);
  dispatch(StackActions.pop());
  expect(state.routes[state.index].key).toBe(tripsKey);
});

it("an older link to the Trip tab still opens a real Home above the existing My Trips list", () => {
  const legacyTabs = {
    ...trips,
    state: {
      routes: [{
        name: "trip",
        key: "trip-tab",
        state: { routes: [{ name: "index", key: "list", params: { tripId: "a", view: "home" } }] },
      }],
    },
  };
  const routes = tripShellBackStack({ routes: [legacyTabs] })!;
  expect(routes[0].key).toBe("tabs");
  expect(routes[0].state?.routes[0].state?.routes[0]).toMatchObject({
    key: "list",
    params: { view: "trips" },
  });
  expect(routes[1]).toEqual({ name: "trip-home", params: { tripId: "a", view: "home" } });
  expect(tripShellBackStack({ routes })).toBeUndefined();
});

it("keeps the most recently visited same-Trip Home when recovering a duplicated stack", () => {
  const latest = { ...home, key: "latest-home-a" };
  const routes = tripShellBackStack({ routes: [trips, home, latest, sections[0]] })!;
  expect(routes[1]).toBe(latest);
});

it("anchors an explicitly requested Ledger journey before the child navigator mounts", () => {
  const ledger = { name: "expenses", params: { screen: "journey/[journeyId]", params: { journeyId: "a" } } };
  expect(tripShellBackStack({ routes: [trips, ledger] })).toEqual([trips, {
    name: "trip-home", params: { tripId: "a", view: "home" },
  }, ledger]);
});

it("only pops Quick Add to an actual Home or Day for the saved Trip", () => {
  const form = { name: "trip-item-expense", params: { journeyId: "a" } };
  expect(hasTripQuickAddParent({ routes: [trips, home, form] }, "a")).toBe(true);
  expect(hasTripQuickAddParent({ routes: [trips, home, sections[0], form] }, "a")).toBe(true);
  expect(hasTripQuickAddParent({ routes: [trips, form] }, "a")).toBe(false);
  expect(hasTripQuickAddParent({ routes: [trips, home, form] }, "another")).toBe(false);
  expect(hasTripQuickAddParent({ index: 1, routes: [trips, home, form] }, "a")).toBe(false);
});
