import { beforeEach, expect, it, vi } from "vitest";
import { readCurrentLoginMethods } from "@/data/auth/linkAppleAccount";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import { readLocalAccountDisplayName } from "@/data/repositories/defaultAccountProfileRepository";
import { GlobalMenu } from "./GlobalMenu";
import type { GlobalMenuModule } from "./globalMenuModel";
const state = vi.hoisted(() => ({
  effects: [] as { run: () => (() => void) | void; deps: readonly unknown[] }[],
  generation: 1,
  params: { tripId: "a", view: "home" },
  path: "/trip",
  ownerParams: null as null | { tripId: string; view: string },
  mountedRoster: null as null | [unknown, unknown],
  mountedIdentity: null as unknown,
  menuVisible: false,
  menuEpoch: { current: 0 },
  loginEmail: null as unknown,
  layoutCursor: 0,
  layouts: [] as { deps: readonly unknown[]; cleanup?: () => void }[],
  actions: null as any,
  ref: { current: null as any },
  requestRef: { current: 0 },
  membersOwnerRef: { current: null as any },
  refCursor: 0,
  setters: [] as any[],
  stateCursor: 0,
  memo: [] as { deps: readonly unknown[]; value: unknown }[],
  cursor: 0,
  cleanup: null as null | (() => void),
  navigate: vi.fn(),
  push: vi.fn(),
  alerts: vi.fn(),
  logout: vi.fn(),
  dispatch: vi.fn(),
  readMembers: vi.fn(),
  guestSave: undefined as undefined | ReturnType<typeof vi.fn>,
  peopleAuthoring: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (value: unknown) => {
    const i = state.stateCursor++;
    const current = i === 4 ? { visible: state.menuVisible, epoch: state.menuEpoch.current } : i === 5 ? state.loginEmail : i === 2 ? state.mountedIdentity : state.mountedRoster && i < 2
      ? state.mountedRoster[i] : value;
    return [current, (state.setters[i] ??= vi.fn())];
  },
  useEffect: (run: () => (() => void) | void, deps: readonly unknown[]) => {
    state.effects.push({ run, deps });
  },
  useLayoutEffect: (effect: () => (() => void) | void, deps: readonly unknown[]) => {
    const i = state.layoutCursor++;
    const prior = state.layouts[i];
    if (!prior || deps.some((value, index) => value !== prior.deps[index])) {
      prior?.cleanup?.();
      state.layouts[i] = { deps, cleanup: effect() ?? undefined };
    }
    state.cleanup = () => state.layouts.forEach((layout) => layout.cleanup?.());
  },
  useRef: () => [state.requestRef, state.membersOwnerRef, state.ref, state.menuEpoch][state.refCursor++],
  useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
  useMemo: (make: () => unknown, deps: readonly unknown[]) => {
    const index = state.cursor++;
    const prior = state.memo[index];
    if (!prior || deps.some((value, i) => !Object.is(value, prior.deps[i])))
      state.memo[index] = { deps, value: make() };
    return state.memo[index].value;
  },
}));
vi.mock("expo-router", () => ({
  useGlobalSearchParams: () => state.params,
  useLocalSearchParams: () => state.ownerParams ?? state.params,
  usePathname: () => state.path,
  useNavigationContainerRef: () => ({
    dispatch: state.dispatch,
    getRootState: () => ({ key: "expo-root", routes: [{
      name: "__root",
      state: { key: "app-stack", routes: [{ name: "(tabs)" }, { name: "trip-home" }] },
    }] }),
  }),
  router: { navigate: state.navigate, push: state.push },
}));
vi.mock("react-native", () => ({ Alert: { alert: state.alerts } }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/native/uiLocalePreference", () => ({ chooseUiLocale: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ clear: vi.fn() }) }));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/data/auth/linkAppleAccount", () => ({ readCurrentLoginMethods: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({ readCommittedLocalSession: vi.fn() }));
vi.mock("@/data/auth/defaultAccountSwitchCoordinator", () => ({
  createDefaultAccountSwitchCoordinator: () => ({ logout: state.logout }),
}));
vi.mock("@/data/repositories/defaultAccountProfileRepository", () => ({
  readLocalAccountDisplayName: vi.fn(async () => null),
}));
vi.mock("@/data/repositories/defaultLedgerReportingRepository", () => ({
  getDefaultLedgerReportingRepository: vi.fn(),
}));
vi.mock("@/features/day-feed/TripViewContext", () => ({
  useTripView: () => ({ quickActions: state.actions }),
}));
vi.mock("@/features/day-feed/TripMembersSheet", () => ({
  TripMembersSheet: "MembersSheet",
}));
vi.mock("@/features/people/ServerParentTripPeople", () => ({
  useServerParentTripPeople: state.peopleAuthoring,
}));
vi.mock("@/data/repositories/tripPreparationSetupRepository", () => ({
  readTripPreparationSetupRepository: async () => ({
    read: state.readMembers,
    addGuestTraveler: state.guestSave,
  }),
}));
vi.mock("@/features/updates/useUpdatesSignal", () => ({ useUpdatesSignal: () => null }));
vi.mock("./AppNavigationMenu", () => ({ AppNavigationMenu: "Menu" }));
const renderTree = (module: GlobalMenuModule = "TRIP", journeyId?: string, guestLedger = false) => {
  state.cursor = state.refCursor = state.stateCursor = state.layoutCursor = 0;
  return GlobalMenu({ module, journeyId, guestLedger }).props.children;
};
const render = (module: GlobalMenuModule = "TRIP") => renderTree(module)[0];
const back = () =>
  (render().props.sections as any[][])
    .flat()
    .find((item) => item.label === "navigation.allTrips");
beforeEach(() => {
  state.effects = [];
  state.push.mockClear();
  vi.mocked(readCommittedLocalSession).mockReset().mockResolvedValue(null);
  vi.mocked(getDefaultLedgerReportingRepository).mockClear();
  state.generation = 1;
  state.params = { tripId: "a", view: "home" };
  state.path = "/trip";
  state.ownerParams = null;
  state.mountedRoster = null;
  state.mountedIdentity = null;
  state.menuVisible = false;
  state.menuEpoch.current = 0;
  state.loginEmail = null;
  vi.mocked(readCurrentLoginMethods).mockReset();
  state.layouts = [];
  state.actions = null;
  state.memo = [];
  state.cleanup = null;
  state.ref.current = null;
  state.requestRef.current = 0;
  state.setters = [];
  state.navigate.mockReset();
  state.alerts.mockReset();
  state.logout.mockReset();
  state.readMembers.mockReset();
  state.guestSave = undefined;
  state.peopleAuthoring.mockReset().mockReturnValue({});
  state.readMembers.mockResolvedValue({
    context: { tripId: "a", generation: 1 },
    members: { state: "AVAILABLE", people: [] },
  });
});
it("uses the existing Workspace return/dirty guard instead of bypassing it", () => {
  state.actions = { tripId: "a", generation: 1, backToTrips: vi.fn() };
  back().onPress();
  expect(state.actions.backToTrips).toHaveBeenCalledOnce();
  expect(state.navigate).not.toHaveBeenCalled();
});
it("All Trips is hidden on My Trips and available from other modules without borrowing a previous Trip", () => {
  state.params.view = "trips";
  state.actions = { tripId: "a", generation: 1, backToTrips: vi.fn() };
  expect(back()).toBeUndefined();
  for (const module of ["LEDGER", "TODAY", "CAPTURE", "UPDATES"] as const) {
    state.path =
      module === "LEDGER"
        ? "/expenses"
        : module === "TODAY"
          ? "/"
          : module === "CAPTURE"
            ? "/capture"
            : "/updates";
    const item = (render(module).props.sections as any[][])
      .flat()
      .find((entry) => entry.label === "navigation.allTrips");
    item.onPress();
  }
  expect(state.actions.backToTrips).not.toHaveBeenCalled();
  expect(state.navigate).toHaveBeenCalledTimes(4);
  expect(state.navigate).toHaveBeenCalledWith({
    pathname: "/trip",
    params: { view: "trips", tripId: "", date: "", zone: "" },
  });
});
it("Create return explicitly stays or discards, and a stale confirmation cannot leave a newer context", () => {
  state.params.view = "create";
  back().onPress();
  const buttons = state.alerts.mock.calls[0][2];
  expect(buttons.map((button: any) => button.text)).toEqual([
    "actionIsland.stay",
    "actionIsland.discard",
  ]);
  buttons[0].onPress?.();
  expect(state.navigate).not.toHaveBeenCalled();
  expect(state.params.view).toBe("create");
  state.params = { tripId: "b", view: "home" };
  render();
  buttons[1].onPress();
  expect(state.navigate).not.toHaveBeenCalled();
  state.params.view = "create";
  back().onPress();
  state.alerts.mock.calls[1][2][1].onPress();
  expect(state.navigate).toHaveBeenCalledOnce();
});
it("old return callbacks cannot bypass newly committed dirty handlers or an account change", () => {
  state.actions = { tripId: "a", generation: 1, backToTrips: vi.fn() };
  const old = back();
  const previous = state.actions;
  state.actions = { tripId: "a", generation: 1, backToTrips: vi.fn() };
  render();
  old.onPress();
  expect(previous.backToTrips).not.toHaveBeenCalled();
  const current = back();
  state.generation = 2;
  current.onPress();
  expect(state.actions.backToTrips).not.toHaveBeenCalled();
  expect(state.navigate).not.toHaveBeenCalled();
});

it("unmounted Menu cannot navigate from a delayed return callback in the same account", () => {
  const retained = back();
  state.cleanup?.();
  retained.onPress();
  expect(state.navigate).not.toHaveBeenCalled();
});

it("Native Home All Trips preserves the current owner guard across a hot cross-Trip sequence", () => {
  for (const tripId of ["auckland", "nelson", "japan", "auckland"]) {
    state.path = "/trip-home";
    state.params = { tripId, view: "home" };
    const backToTrips = vi.fn();
    state.actions = { tripId, generation: 1, backToTrips };
    back().onPress();
    expect(backToTrips).toHaveBeenCalledOnce();
    expect(state.navigate).not.toHaveBeenCalled();
  }
});

it("Home and Day open scoped Documents while Photos keeps its existing future boundary", () => {
  const editTrip = vi.fn(),
    chooseDay = vi.fn(),
    members = vi.fn();
  state.actions = { tripId: "a", generation: 1, editTrip, chooseDay, members };
  for (const view of ["home", "day"]) {
    state.params.view = view;
    if (view === "day") state.actions = null; // Home focus cleanup unregisters its actions.
    const items = (render().props.sections as any[][]).flat();
    expect(
      items.some((item) => ["tripHome.edit", "dayFeed.openDay"].includes(item.label)),
    ).toBe(false);
    expect(
      items
        .filter((item) => item.label === "people.title" || item.label.startsWith("tripHome."))
        .map((item) => item.label),
    ).toEqual(["people.title", "tripHome.documents", "tripHome.photos"]);
    const documents = items.find((entry) => entry.label === "tripHome.documents");
    expect(documents.disabled).not.toBe(true);
    documents.onPress();
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/documents",
      params: { tripId: "a", scope: "TRIP", fromTripHome: "1" },
    });
    const photos = items.find((entry) => entry.label === "tripHome.photos");
    expect(photos.disabled).toBe(true);
  }
  expect(editTrip).not.toHaveBeenCalled();
  expect(chooseDay).not.toHaveBeenCalled();
});

it("reads Members through the owning reader after Home actions unmount, with stale account callbacks fenced", async () => {
  state.params.view = "day";
  state.actions = null;
  const items = (render().props.sections as any[][]).flat();
  const entry = items.find((item) => item.label === "people.title");
  entry.onPress();
  await vi.waitFor(() => expect(state.readMembers).toHaveBeenCalledWith("a"));
  state.readMembers.mockClear();
  state.generation = 2;
  entry.onPress();
  await Promise.resolve();
  expect(state.readMembers).not.toHaveBeenCalled();
});

it("drops delayed member reads after route changes and closes stale sheets on A to B to A", async () => {
  let resolve!: (value: any) => void;
  state.readMembers.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const entry = (render().props.sections as any[][])
    .flat()
    .find((item) => item.label === "people.title");
  entry.onPress();
  await vi.waitFor(() => expect(state.readMembers).toHaveBeenCalledOnce());
  state.params = { tripId: "b", view: "day" };
  render();
  state.params = { tripId: "a", view: "day" };
  render();
  await Promise.resolve();
  for (const setter of state.setters) setter.mockClear();
  resolve({
    context: { tripId: "a", generation: 1 },
    members: { state: "AVAILABLE", people: [] },
  });
  await Promise.resolve();
  await Promise.resolve();
  for (const setter of state.setters) expect(setter).not.toHaveBeenCalled();
});

it("closing or unmounting invalidates an in-flight member read", async () => {
  for (const interrupt of ["close", "unmount"] as const) {
    let resolve!: (value: any) => void;
    state.readMembers.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    state.layouts = [];
    const children = renderTree();
    children[0].props.sections
      .flat()
      .find((item: any) => item.label === "people.title")
      .onPress();
    await Promise.resolve();
    await Promise.resolve();
    if (interrupt === "close") children[1].props.onClose();
    else state.cleanup?.();
    for (const setter of state.setters) setter.mockClear();
    resolve({
      context: { tripId: "a", generation: 1 },
      members: { state: "AVAILABLE", people: [] },
    });
    await Promise.resolve();
    await Promise.resolve();
    for (const setter of state.setters) expect(setter).not.toHaveBeenCalled();
  }
});

it("shows Sign In on Home after a committed no-session read", async () => {
  state.path = "/trip-home";
  const take = () => {
    const { identity, sections } = render().props;
    const auth = sections.flat().filter(({ label }: { label: string }) =>
      ["navigation.signIn", "navigation.logOut"].includes(label));
    return { identity, auth };
  };
  expect(take()).toEqual({ identity: undefined, auth: [] });
  state.effects.at(-1)!.run();
  await vi.waitFor(() => expect(state.setters[2]).toHaveBeenCalledWith({ generation: 1, identity: null }));
  state.mountedIdentity = state.setters[2].mock.lastCall[0];
  const { identity, auth } = take();
  expect(identity).toBeUndefined();
  expect(auth.map(({ label }: { label: string }) => label)).toEqual(["navigation.signIn"]);
  auth[0].onPress();
  expect(state.push).toHaveBeenCalledExactlyOnceWith("/foundation");
  state.generation++;
  auth[0].onPress();
  expect(state.push).toHaveBeenCalledTimes(1);
});

it("keeps the account card and logout for a committed offline session", async () => {
  const identity = { userId: "a", displayName: "Account A", email: null };
  vi.mocked(readCommittedLocalSession).mockResolvedValue({
    identity, accessToken: null, refreshToken: null, expiresAt: null,
  });
  render();
  state.effects.at(-1)!.run();
  await vi.waitFor(() => expect(state.setters[2]).toHaveBeenCalledWith({ generation: 1, identity }));
  state.mountedIdentity = state.setters[2].mock.lastCall[0];
  const { identity: card, sections } = render().props;
  expect(card.primary).toBe("Account A");
  const items = sections.flat();
  expect(items.some(({ label }: { label: string }) => label === "navigation.signIn")).toBe(false);
  const logout = items.find(({ label }: { label: string }) => label === "navigation.logOut");
  expect(logout).toBeDefined();
  logout.onPress();
  expect(state.alerts).toHaveBeenCalledTimes(1);
  state.generation++;
  state.alerts.mock.calls[0][2][1].onPress();
  logout.onPress();
  expect(state.alerts).toHaveBeenCalledTimes(1);
  expect(state.logout).not.toHaveBeenCalled();
  expect(render().props.identity).toBeUndefined();
});

it("keeps auth actions hidden when the local session read fails", async () => {
  vi.mocked(readCommittedLocalSession).mockRejectedValue(new Error("storage unavailable"));
  render();
  state.effects.at(-1)!.run();
  await vi.waitFor(() => expect(state.setters[2]).toHaveBeenCalledWith(null));
  state.mountedIdentity = state.setters[2].mock.lastCall[0];
  const { identity, sections } = render().props;
  expect(identity).toBeUndefined();
  expect(sections.flat().map(({ label }: { label: string }) => label)).not.toContain("navigation.signIn");
  expect(sections.flat().map(({ label }: { label: string }) => label)).not.toContain("navigation.logOut");
});

it("reloads gated menu identity by generation without opening Ledger on My Trips", async () => {
  const identity = { userId: "b", displayName: "Account B", email: "b@example.invalid" };
  vi.mocked(readCommittedLocalSession).mockResolvedValue({ identity } as never);
  render();
  const effect = state.effects.at(-1)!;
  expect(effect.deps).toEqual([undefined, 1, state.path]);
  effect.run();
  await Promise.resolve();
  await Promise.resolve();
  expect(state.setters[2]).toHaveBeenCalledWith({ generation: 1, identity });
  expect(readLocalAccountDisplayName).toHaveBeenCalledWith("b");
  expect(getDefaultLedgerReportingRepository).not.toHaveBeenCalled();
});
it("ignores a late identity snapshot from a superseded account generation", async () => {
  let finish!: (value: any) => void;
  vi.mocked(readCommittedLocalSession).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render();
  state.effects.at(-1)!.run();
  state.generation = 2;
  finish({ identity: { userId: "a" } });
  await Promise.resolve();
  await Promise.resolve();
  expect(state.setters[2]).not.toHaveBeenCalled();
});

it("does not navigate a retained Documents action across an account generation change", () => {
  const item = (render().props.sections as any[][])
    .flat()
    .find((row) => row.label === "tripHome.documents");
  state.generation = 2;
  item.onPress();
  expect(state.push).not.toHaveBeenCalled();
});
it("makes Documents discoverable outside the selected Trip without borrowing another scope", () => {
  state.path = "/trip";
  state.params = { tripId: "", view: "trips" };
  const item = (render().props.sections as any[][])
    .flat()
    .find((row) => row.label === "tripHome.documents");
  item.onPress();
  expect(state.push).toHaveBeenCalledWith({ pathname: "/documents", params: {} });
});

it("uses the Guest local save for the menu roster without exposing Account invite or refresh", async () => {
  const localSave = vi.fn().mockResolvedValue(undefined);
  state.guestSave = localSave;
  const context = { accountId: "guest", tripId: "a", generation: 1 };
  const before = { context, members: { state: "AVAILABLE", people: [] } };
  const after = { ...before, members: { ...before.members, people: [{ personId: "traveler" }] } };
  state.readMembers.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
  const children = renderTree();
  children[0].props.sections.flat().find((item: any) => item.label === "people.title").onPress();
  await vi.waitFor(() => expect(state.setters[1]).toHaveBeenLastCalledWith({ tripId: "a", generation: 1 }));
  state.mountedRoster = [state.setters[0].mock.lastCall[0], state.setters[1].mock.lastCall[0]];
  state.ownerParams = state.params;
  state.params = { tripId: "", view: "" };
  state.path = "/trip-members-sheet";
  const roster = renderTree()[1].props;
  expect(roster.accountId).toBeUndefined();
  expect(roster.onInvitePerson).toBeUndefined();
  expect(state.peopleAuthoring).toHaveBeenLastCalledWith(expect.objectContaining({ setup: null }));
  const input = { operationId: "op", personId: "traveler", displayName: "QA Bee" };
  await roster.onAddTraveler(input);
  expect(localSave).toHaveBeenCalledExactlyOnceWith(context, input);
  expect(state.setters[0]).toHaveBeenLastCalledWith(expect.objectContaining({ members: after.members }));
  state.generation = 2;
  await expect(roster.onAddTraveler(input)).rejects.toThrow("PEOPLE_CONTEXT_CHANGED");
  expect(localSave).toHaveBeenCalledOnce();
});

it("keeps the already-read roster mounted when its hosted route takes focus", async () => {
  const children = renderTree();
  children[0].props.sections
    .flat()
    .find((item: any) => item.label === "people.title")
    .onPress();
  await vi.waitFor(() => expect(state.setters[1]).toHaveBeenLastCalledWith({
    tripId: "a",
    generation: 1,
  }));
  state.mountedRoster = [state.setters[0].mock.lastCall[0], state.setters[1].mock.lastCall[0]];
  state.ownerParams = state.params;
  state.params = { tripId: "", view: "" };
  state.path = "/trip-members-sheet";
  state.actions = null;
  state.setters[0].mockClear();
  state.setters[1].mockClear();

  const addTraveler = vi.fn(async () => undefined);
  state.peopleAuthoring.mockReturnValue({ onAddTraveler: addTraveler });
  const opened = renderTree()[1].props;
  expect(opened).toMatchObject({ tripId: "a", visible: true, members: { state: "AVAILABLE" } });
  expect(state.peopleAuthoring).toHaveBeenLastCalledWith(expect.objectContaining({
    tripId: "a", generation: 1, setup: state.mountedRoster[0],
  }));
  expect(opened.onAddTraveler).toBe(addTraveler);
  expect(state.setters[0]).not.toHaveBeenCalled();
  expect(state.setters[1]).not.toHaveBeenCalled();
  expect(state.readMembers).toHaveBeenCalledOnce();

  state.ownerParams = { tripId: "b", view: "day" };
  expect(renderTree()[1].props.visible).toBe(false);
  opened.onInvitePerson("member-a");
  expect(state.push).not.toHaveBeenCalled();
});


it.each(["TRIP", "LEDGER", "TODAY", "CAPTURE", "UPDATES"] as const)(
  "keeps Settings available and removes its duplicate Language shortcut from %s",
  (module) => {
    const labels = render(module).props.sections.flat().map((item: any) => item.label);
    expect(labels).toContain("navigation.settings");
    expect(labels).not.toContain("navigation.language");
  },
);

it.each([false, true])(
  "opens the current Ledger trip in the existing People sheet (guest %s)",
  async (guest) => {
    state.path = "/expenses";
    state.params = { tripId: "other", view: "home" };
    const context = { tripId: "ledger-trip", accountId: guest ? "guest" : "account", generation: 1 };
    const members = { state: "AVAILABLE", people: [] };
    state.readMembers.mockResolvedValue({ context, members });
    if (guest) state.guestSave = vi.fn();
    const people = (tree: any[]) => tree[0].props.sections.flat().find(
      (item: any) => item.label === "people.title",
    );
    expect(people(renderTree("LEDGER"))).toBeUndefined();
    const old = people(renderTree("LEDGER", "old-ledger-trip", guest));
    const entry = people(renderTree("LEDGER", "ledger-trip", guest));
    old.onPress();
    await Promise.resolve();
    expect(state.readMembers).not.toHaveBeenCalled();
    await Promise.resolve();
    entry.onPress();
    await vi.waitFor(() => expect(state.setters[1]).toHaveBeenLastCalledWith({
      tripId: "ledger-trip", generation: 1,
    }));
    expect(state.readMembers).toHaveBeenCalledExactlyOnceWith("ledger-trip");
    state.mountedRoster = [state.setters[0].mock.lastCall[0], state.setters[1].mock.lastCall[0]];
    state.path = "/trip-members-sheet";
    expect(renderTree("LEDGER", "ledger-trip", guest)[1].props).toMatchObject({
      tripId: "ledger-trip", visible: true, members,
      accountId: guest ? undefined : "account",
    });
    expect(renderTree("LEDGER", "next-ledger-trip", guest)[1].props.visible).toBe(false);
  },
);

it("drops the previous Account's Trip stack on successful logout", async () => {
  state.path = "/trip-day";
  state.mountedIdentity = { generation: state.generation, identity: { userId: "old-account" } };
  state.logout.mockImplementationOnce(async () => { state.generation++; });
  const item = render().props.sections.flat().find((item: { label: string }) => item.label === "navigation.logOut");
  item.onPress();
  state.alerts.mock.lastCall?.[2].find((button: { style: string }) => button.style === "destructive").onPress();
  await new Promise((resolve) => setImmediate(resolve));
  expect(state.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "RESET",
    target: "app-stack",
    payload: {
      index: 1,
      routes: [
        { name: "(tabs)", params: { screen: "trip", params: { view: "trips" } } },
        { name: "foundation" },
      ],
    },
  });
});

it("uses the current provider's verified masked address when the menu opens", async () => {
  state.mountedIdentity = {
    generation: 1,
    signInMethod: "google",
    identity: { userId: "a", displayName: "Account A", email: "otp@example.invalid" },
  };
  state.menuVisible = true;
  vi.mocked(readCurrentLoginMethods).mockResolvedValue({
    currentMethod: "google", currentMethodEmail: "google@provider.invalid", methods: ["google", "email"],
  });

  expect(render().props.identity.secondary).toBe("account.methodGoogle");
  state.effects.at(-2)!.run();
  await vi.waitFor(() => expect(state.setters[5]).toHaveBeenCalledWith({
    generation: 1, accountId: "a", method: "google", epoch: 0, mask: "g•••@provider.invalid",
  }));
  state.loginEmail = state.setters[5].mock.lastCall[0];
  expect(render().props.identity.secondary).toBe("g•••@provider.invalid");

  state.generation = 2;
  state.mountedIdentity = {
    generation: 2,
    signInMethod: "apple",
    identity: { userId: "b", displayName: "Account B", email: "b@example.invalid" },
  };
  expect(render().props.identity.secondary).toBe("account.methodApple");
});

it("does not request verified login details on menu mount with the menu closed", () => {
  state.mountedIdentity = {
    generation: 1,
    signInMethod: "google",
    identity: { userId: "a", displayName: "Account A", email: "otp@example.invalid" },
  };
  render();
  state.effects.at(-2)!.run();
  expect(readCurrentLoginMethods).not.toHaveBeenCalled();
});

it("discards a pending email read synchronously when the menu closes and reopens", async () => {
  state.mountedIdentity = {
    generation: 1,
    signInMethod: "google",
    identity: { userId: "a", displayName: "Account A", email: "otp@example.invalid" },
  };
  state.menuVisible = true;
  let release!: (value: Awaited<ReturnType<typeof readCurrentLoginMethods>>) => void;
  vi.mocked(readCurrentLoginMethods).mockReturnValue(new Promise(resolve => { release = resolve; }));
  const menu = render();
  state.effects.at(-2)!.run();
  menu.props.onVisibilityChange(false);
  menu.props.onVisibilityChange(true);
  release({ currentMethod: "google", currentMethodEmail: "stale@provider.invalid", methods: ["google"] });
  await Promise.resolve();
  expect(state.setters[5]).not.toHaveBeenCalled();
  expect(render().props.identity.secondary).toBe("account.methodGoogle");
});
