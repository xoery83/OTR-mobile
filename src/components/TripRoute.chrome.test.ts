import { Children, isValidElement, type ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import TripRoute from "../../app/(tabs)/trip";
const route = vi.hoisted(() => ({
  intent: null as string | null,
  generation: 5,
  push: vi.fn(),
  setParams: vi.fn(),
  openCreate: vi.fn(),
  focusEffect: undefined as (() => void | (() => void)) | undefined,
  params: {} as { tripId?: string; view?: string; tripSignIn?: string },
  chrome: null as null | {
    tripId: string;
    generation: number;
    navigationVisible: boolean;
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: () => route.generation,
  useState: () => [route.intent, (intent: string | null) => { route.intent = intent; }],
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => route.generation,
  subscribeAccountGeneration: vi.fn(),
}));
vi.mock("@/features/day-feed/TripViewContext", () => ({
  useTripView: () => ({ dayShellChrome: route.chrome }),
}));
beforeEach(() => {
  route.chrome = null;
  route.intent = null;
  route.generation = 5;
  route.push.mockClear();
  route.setParams.mockClear();
  route.openCreate.mockReset();
});
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => route.params,
  useFocusEffect: (effect: typeof route.focusEffect) => { route.focusEffect = effect; },
  useNavigation: () => ({ isFocused: () => true }),
  router: { push: route.push, setParams: route.setParams },
}));
vi.mock("expo-router/react-navigation", () => ({ useRoute: () => ({ key: "my-trips" }) }));
vi.mock("@/components/AccountManagementScreen", () => ({ AccountManagementScreen: "HostedSignInOwner" }));
vi.mock("@/features/day-feed/hostedTripCreate", () => ({ openHostedTripCreate: route.openCreate }));
vi.mock("@/data/auth/localTripAccess", () => ({
  readLocalTripPrincipal: async () => ({ kind: "SIGNED_OUT" }),
}));
vi.mock("react-native", () => ({ View: "View" }));
vi.mock("@/features/day-feed/TripScreen", () => ({ TripScreen: "TripScreen" }));
vi.mock("@/components/GlobalMenu", () => ({ GlobalMenu: "Menu" }));
vi.mock("@/features/trip-search/TripSearchEntry", () => ({ TripSearchEntry: "Search" }));
vi.mock("@/components/navigationChrome", () => ({ NavigationContentFrame: "Frame" }));
function children() {
  return Children.toArray(TripRoute().props.children).filter(
    isValidElement,
  ) as ReactElement<any>[];
}
it("Day assigns its measured inset to the scrolling header and retains native controls", () => {
  route.params = { tripId: "actual", view: "day" };
  const [menu, search, frame] = children();
  expect(menu.props.nativeToolbar).toBe(true);
  expect(search.props.nativeToolbar).toBe(true);
  expect(frame.type).toBe("Frame");
  expect(frame.props.underlapHeader).toBe(true);
  expect(frame.props.children.props.contentFrameManaged).toBe(false);
});
it("My Trips and Create retain the default Frame's sole inset ownership", () => {
  for (const view of ["trips", "create"]) {
    route.params = { view };
    const frame = children()[2];
    expect(frame.props.underlapHeader).toBe(false);
    expect(frame.props.children.props.contentFrameManaged).toBe(true);
  }
});
it("Home still uses its existing immersive view and independent native edit action", () => {
  route.params = { tripId: "actual", view: "home" };
  const [, search, container] = children();
  expect(container.type).toBe("Frame");
  expect(container.props.underlapHeader).toBe(true);
  expect(container.props.children.props.contentFrameManaged).toBe(false);
  expect(search.props.showUnavailableTripEdit).toBe(true);
});

it("hides native Menu/Search only for the current Day scope and restores them on reversal", () => {
  route.params = { tripId: "actual", view: "day" };
  route.chrome = { tripId: "actual", generation: 5, navigationVisible: false };
  expect(children().map((n) => n.type)).toEqual(["Frame"]);
  route.chrome.navigationVisible = true;
  expect(children()).toHaveLength(3);
  route.chrome = { tripId: "other", generation: 5, navigationVisible: false };
  expect(children()).toHaveLength(3);
  route.chrome = { tripId: "actual", generation: 4, navigationVisible: false };
  expect(children()).toHaveLength(3);
  route.chrome.generation = 5;
  route.params.view = "home";
  expect(children()).toHaveLength(3);
});

it("keeps My Trips mounted while signing in and skips the original action on cancel", () => {
  route.params = {};
  children()[2].props.children.props.onMyTripsSignIn("SIGN_IN");
  const [, , frame, owner] = children();
  expect(frame.props.children.type).toBe("TripScreen");
  expect(owner.type).toBe("HostedSignInOwner");
  expect(owner.props.returningTripAction).toBeUndefined();
  owner.props.finishEmbeddedSignIn();
  expect(children()).toHaveLength(3);
  expect(route.push).not.toHaveBeenCalled();
  expect(route.openCreate).not.toHaveBeenCalled();
});

it.each(["IMPORT", "CREATE"])("resumes %s with the committed account generation", (intent) => {
  route.params = {};
  children()[2].props.children.props.onMyTripsSignIn(intent);
  const owner = children()[3];
  route.generation++;
  expect(children()[3].type).toBe(owner.type);
  expect(children()[3].props.returningTripAction).toBe(intent);
  route.openCreate.mockReturnValue(true);
  owner.props.finishEmbeddedSignIn(true);
  expect(children()).toHaveLength(3);
  if (intent === "IMPORT") expect(route.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/import-plans",
    params: { origin: "TRIPS", originGeneration: "6", importOriginRouteKey: "my-trips" },
  });
  else expect(route.openCreate).toHaveBeenCalledExactlyOnceWith("my-trips", 6);
});

it("consumes a returning sign-in handoff only for the originating generation", async () => {
  route.params = { tripSignIn: "CREATE:4" };
  children();
  route.focusEffect?.();
  expect(route.intent).toBeNull();
  expect(route.setParams).toHaveBeenCalledExactlyOnceWith({ tripSignIn: "" });

  route.params = { tripSignIn: "CREATE:5" };
  children();
  route.focusEffect?.();
  await Promise.resolve();
  expect(route.intent).toBe("CREATE");
  expect(route.openCreate).not.toHaveBeenCalled();
});
