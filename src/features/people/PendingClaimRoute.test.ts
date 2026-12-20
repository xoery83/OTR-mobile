import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import PendingClaimRoute from "../../../app/trip-invitations/request";
const run = vi.hoisted(() => ({
  params: {} as Record<string, unknown>,
  generation: 3,
  focused: true,
  accountId: "",
  cursor: 0,
  hooks: [] as any[],
  pending: [] as (() => void)[],
  deps: undefined as unknown[] | undefined,
  cleanup: undefined as (() => void) | undefined,
  capture: vi.fn(),
  guard: vi.fn(),
  ports: vi.fn(),
  create: vi.fn(),
  session: vi.fn(),
  push: vi.fn(),
  dismissTo: vi.fn(),
}));
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useState: (value: unknown) => {
    const i = run.cursor++;
    if (!(i in run.hooks)) run.hooks[i] = value;
    return [
      run.hooks[i],
      (next: unknown) => {
        run.hooks[i] = next;
      },
    ];
  },
  useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  useEffect: (effect: () => () => void, deps: unknown[]) => {
    if (!run.deps || deps.some((v, i) => v !== run.deps![i])) {
      run.deps = deps;
      run.pending.push(() => {
        run.cleanup?.();
        run.cleanup = effect();
      });
    }
  },
}));
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  router: { back: vi.fn(), push: run.push, dismissTo: run.dismissTo },
  useNavigation: () => ({ getState: () => ({ index: 0 }), isFocused: () => true }),
  useLocalSearchParams: () => run.params,
}));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => run.focused }));
vi.mock("@/components/AccountManagementScreen", () => ({ AccountManagementScreen: "AccountManagementScreen" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "AppIcon" }));
vi.mock("./PersonRow", () => ({ PersonAvatar: "PersonAvatar" }));
vi.mock("@/features/trip-cover/tripCoverSources", () => ({ tripCoverSources: {} }));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetRoutePanel" }));
vi.mock("react-native", () => ({
  View: "View",
  StyleSheet: { create: (s: unknown) => s },
}));
vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: async () => run.accountId,
  readAdoptedLocalSession: run.session,
  readNativeDirectedInvitePorts: run.ports,
}));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountRequestContext: run.capture,
  assertAccountRequestContext: run.guard,
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => run.generation,
  subscribeAccountGeneration: () => () => {},
}));
vi.mock("./pendingClaimSubmissionController", () => ({
  createPendingClaimSubmissionController: run.create,
}));
vi.mock("./PendingClaimSubmissionScreen", () => ({
  PendingClaimSubmissionScreen: "ResolutionScreen",
}));
vi.mock("@/ui/controls", () => ({ UiSection: "Section", UiText: "Text", UiButton: "Button" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
const nodes = (v: any): any[] =>
  Array.isArray(v) ? v.flatMap(nodes) : v?.props ? [v, ...nodes(v.props.children)] : [];
const render = () => {
  run.cursor = 0;
  return nodes(PendingClaimRoute());
};
const effects = async () => {
  run.pending.splice(0).forEach((effect) => effect());
  await new Promise((resolve) => setImmediate(resolve));
};
beforeEach(() => {
  run.params = {};
  run.generation = 3;
  run.focused = true;
  run.accountId = randomUUID();
  run.session.mockReset().mockImplementation(async () => ({
    identity: { userId: run.accountId, displayName: "Recipient Account", email: "private@example.test" },
  }));
  run.push.mockReset();
  run.dismissTo.mockReset();
  run.cursor = 0;
  run.hooks = [];
  run.pending = [];
  run.deps = undefined;
  run.cleanup = undefined;
  run.capture.mockReset().mockImplementation(async (tripId) => ({
    accountId: run.accountId,
    tripId,
    generation: run.generation,
  }));
  run.guard.mockReset().mockImplementation(async (context) => {
    if (context.accountId !== run.accountId || context.generation !== run.generation)
      throw Error("STALE");
  });
  run.ports
    .mockReset()
    .mockReturnValue({
      account: "accountPort",
      reader: "invitationsPort",
      resolutionReader: "previewPort",
      attempts: "originalPort",
      refreshAndReadPeople: "readbackPort",
    });
  run.create.mockReset().mockImplementation((context, inviteId) => ({
    context,
    inviteId,
    load: vi.fn(async () => {}),
    getSnapshot: vi.fn(() => ({ phase: "READY" })),
    dispose: vi.fn(),
  }));
});
it.each([
  {},
  { tripId: randomUUID() },
  { tripId: "bad", inviteId: randomUUID() },
  { tripId: randomUUID(), inviteId: "bad" },
  { tripId: [randomUUID()], inviteId: randomUUID() },
])(
  "never invents a request or starts qualification for invalid params",
  async (params) => {
    run.params = params;
    const tree = render();
    await effects();
    expect(
      tree.some((n) => n.props.children === "people.claimResolution.unavailable"),
    ).toBe(true);
    expect(run.capture).not.toHaveBeenCalled();
    expect(run.ports).not.toHaveBeenCalled();
    expect(run.create).not.toHaveBeenCalled();
  },
);
it("binds the exact supplied request/Trip and existing Account scope, loads once and releases on unmount", async () => {
  const tripId = randomUUID(),
    inviteId = randomUUID();
  run.params = { tripId, inviteId };
  render();
  await effects();
  expect(run.create).toHaveBeenCalledWith(
    { accountId: run.accountId, tripId, generation: 3 },
    inviteId,
    {
      account: "accountPort",
      invitations: "invitationsPort",
      reader: "previewPort",
      attempts: "originalPort",
      refreshAndReadPeople: "readbackPort",
      retainDirectedSelection: expect.any(Function),
    },
    undefined,
  );
  const c = run.create.mock.results[0].value;
  expect(c.load).toHaveBeenCalledOnce();
  expect(render().find((n) => n.type === "ResolutionScreen").props.controller).toBe(c);
  run.cleanup?.();
  expect(c.dispose).toHaveBeenCalledOnce();
});
it("generation change hides the old controller before the new effect and disposes its scope", async () => {
  run.params = { tripId: randomUUID(), inviteId: randomUUID() };
  render();
  await effects();
  const old = run.create.mock.results[0].value;
  run.generation++;
  run.accountId = randomUUID();
  expect(render().some((n) => n.type === "ResolutionScreen")).toBe(false);
  await effects();
  expect(old.dispose).toHaveBeenCalledOnce();
});


it("preserves only the original reference during Guest sign-in and requalifies the adopted Account", async () => {
  const tripId = randomUUID(), inviteId = randomUUID();
  run.params = { tripId, inviteId };
  run.session.mockResolvedValueOnce(null);
  render();
  await effects();
  const signIn = render().find(node => node.props.label === "people.joinTrip.signIn");
  expect(signIn).toBeDefined();
  expect(run.create).not.toHaveBeenCalled();
  signIn.props.onPress();
  expect(run.push).not.toHaveBeenCalled();
  const accountScreen = render().find(node => node.type === "AccountManagementScreen");
  expect(accountScreen).toBeDefined();
  run.generation++;
  run.accountId = randomUUID();
  accountScreen.props.finishEmbeddedSignIn();
  render();
  await effects();
  expect(run.create).toHaveBeenCalledExactlyOnceWith(
    { tripId, generation: run.generation, accountId: run.accountId }, inviteId, expect.any(Object), undefined,
  );
  expect(render().find(node => node.type === "ResolutionScreen").props.account).toEqual({
    name: "Recipient Account", email: "p•••@example.test",
  });
});

it.each(["JOINED", "ALREADY_JOINED"])("routes to the exact Trip Home after Native verifies membership (%s)", async phase => {
  const tripId = randomUUID(), inviteId = randomUUID();
  if (phase === "ALREADY_JOINED") {
    run.params = { tripId, inviteId, generalRequestId: randomUUID() };
    run.ports.mockReturnValueOnce({
      ...run.ports(),
      generalClaimIntake: { generalReference: vi.fn(), verify: vi.fn(), assertRequestWithinGate: vi.fn() },
    });
  } else run.params = { tripId, inviteId };
  render();
  await effects();
  const props = render().find(node => node.type === "ResolutionScreen").props;
  props.onJoined();
  expect(run.dismissTo).not.toHaveBeenCalled();
  props.controller.getSnapshot.mockReturnValue({ phase });
  props.onJoined();
  expect(run.dismissTo).toHaveBeenCalledExactlyOnceWith({
    pathname: "/trip-home", params: { tripId, view: "home" },
  });
  run.generation++;
  props.onJoined();
  expect(run.dismissTo).toHaveBeenCalledOnce();
});

it("waits for Account to return focus before opening the original invitation with the newly signed-in account", async () => {
  const tripId = randomUUID(), inviteId = randomUUID();
  run.params = { tripId, inviteId };
  render();
  await effects();
  const original = run.create.mock.results[0].value;

  run.focused = false;
  run.generation++;
  run.accountId = randomUUID();
  render();
  await effects();
  expect(original.dispose).toHaveBeenCalledOnce();
  expect(run.session).toHaveBeenCalledTimes(1);

  run.focused = true;
  render();
  await effects();
  expect(run.create).toHaveBeenLastCalledWith(
    { accountId: run.accountId, tripId, generation: 4 },
    inviteId,
    expect.any(Object),
    undefined,
  );
  expect(render().find((node) => node.type === "ResolutionScreen")?.props.controller).not.toBe(original);
});
