import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { DirectedInviteFlow } from "./DirectedInviteFlow";
const run = vi.hoisted(() => ({
  params: {} as Record<string, unknown>,
  generation: 3,
  accountId: "",
  cursor: 0,
  hooks: [] as any[],
  pending: [] as (() => void)[],
  effectDeps: new Map<number, unknown[]>(),
  effectCleanups: new Map<number, () => void>(),
  cleanup: undefined as (() => void) | undefined,
  capture: vi.fn(),
  guard: vi.fn(),
  ports: vi.fn(),
  create: vi.fn(),
}));
vi.mock("react", () => ({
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
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const i = run.cursor++;
    const prior = run.effectDeps.get(i);
    if (!prior || deps.some((v, j) => v !== prior[j])) {
      run.effectDeps.set(i, deps);
      run.pending.push(() => {
        run.effectCleanups.get(i)?.();
        const cleanup = effect();
        if (cleanup) run.effectCleanups.set(i, cleanup);
        else run.effectCleanups.delete(i);
      });
    }
    run.cleanup = () => run.effectCleanups.forEach(cleanup => cleanup());
  },
}));
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  useLocalSearchParams: () => run.params,
}));
vi.mock("react-native", () => ({
  View: "View",
  ScrollView: "ScrollView",
  StyleSheet: { create: (s: unknown) => s },
}));
vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: async () => run.accountId,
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
vi.mock("./directedInviteControllers", () => ({
  createDirectedInviteController: run.create,
}));
vi.mock("./DirectedInviteScreens", () => ({
  DirectedInviteScreen: "ResolutionScreen",
}));
vi.mock("@/data/repositories/targetedMemberLinkRepository", () => ({ createTargetedMemberLinkRepository: () => ({ searchHistory: async () => [] }) }));
vi.mock("./TargetedMemberLinkCard", () => ({ TargetedMemberLinkCard: "TargetedMemberLinkCard" }));
vi.mock("./AccountBoundInviteLink", () => ({ AccountBoundInviteLink: "AccountBoundInviteLink" }));
vi.mock("./PersonRow", () => ({ PersonAvatar: "Avatar", PersonStatus: "PersonStatus" }));
vi.mock("@/ui/forms", () => ({ UiTextInput: "TextInput" }));
vi.mock("@/data/repositories/tripPreparationSetupRepository", () => ({
  readTripPreparationSetupRepository: async () => ({ read: async () => ({
    context: { accountId: run.accountId, generation: run.generation }, members: { state: "UNKNOWN" },
  }) }),
}));
vi.mock("@/data/auth/localTripAccess", () => ({
  readLocalTripRepository: async () => ({ getTrip: async () => null }),
}));
vi.mock("@/ui/controls", () => ({ UiSection: "Section", UiText: "Text" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
const nodes = (v: any): any[] =>
  Array.isArray(v) ? v.flatMap(nodes) : v?.props ? [v, ...nodes(v.props.children)] : [];
const render = () => {
  run.cursor = 0;
  return nodes(DirectedInviteFlow(run.params));
};
const effects = async () => {
  run.pending.splice(0).forEach((effect) => effect());
  await new Promise((resolve) => setImmediate(resolve));
};
beforeEach(() => {
  run.params = {};
  run.generation = 3;
  run.accountId = randomUUID();
  run.cursor = 0;
  run.hooks = [];
  run.pending = [];
  run.effectDeps.clear();
  run.effectCleanups.clear();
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
    });
  run.create.mockReset().mockImplementation((context, personId) => ({
    context,
    personId,
    load: vi.fn(async () => {}),
    dispose: vi.fn(),
    getSnapshot: () => ({ outcome: null }),
  }));
});
it.each([
  {},
  { tripId: randomUUID() },
  { tripId: "bad", personId: randomUUID() },
  { tripId: randomUUID(), personId: "bad" },
  { tripId: [randomUUID()], personId: randomUUID() },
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
    personId = randomUUID();
  run.params = { tripId, personId };
  render();
  await effects();
  expect(run.create).toHaveBeenCalledWith(
    { accountId: run.accountId, tripId, generation: 3 },
    personId,
    {
      account: "accountPort",
      reader: "invitationsPort",
      resolutionReader: "previewPort",
      attempts: "originalPort",
    },
  );
  const c = run.create.mock.results[0].value;
  expect(c.load).toHaveBeenCalledOnce();
  expect(render().find((n) => n.type === "ResolutionScreen").props.controller).toBe(c);
  run.cleanup?.();
  expect(c.dispose).toHaveBeenCalledOnce();
});
it("generation change hides the old controller before the new effect and disposes its scope", async () => {
  run.params = { tripId: randomUUID(), personId: randomUUID() };
  render();
  await effects();
  const old = run.create.mock.results[0].value;
  run.generation++;
  run.accountId = randomUUID();
  expect(render().some((n) => n.type === "ResolutionScreen")).toBe(false);
  await effects();
  expect(old.dispose).toHaveBeenCalledOnce();
});

it("shows the locally selected person and gives the link its scope before recipient lookup", async () => {
  const tripId = randomUUID();
  const personId = randomUUID();
  const context = { accountId: run.accountId, tripId, generation: run.generation };
  run.params = {
    tripId,
    personId,
    presentation: {
      context,
      person: { personId, displayName: "Celine" },
      tripName: "Synthetic Journey",
    },
  };
  run.ports.mockImplementation(() => new Promise(() => {}));
  const tree = render();
  expect(tree.find(node => node.type === "Avatar")?.props.name).toBe("Celine");
  expect(tree.find(node => node.type === "TextInput")?.props.value).toBe("Celine");
  expect(tree.find(node => node.type === "TargetedMemberLinkCard")?.props)
    .toMatchObject({ context, personId });
  await effects();
  expect(run.create).not.toHaveBeenCalled();
  run.generation++;
  expect(render().find(node => node.type === "TargetedMemberLinkCard")?.props.context)
    .toBeUndefined();
  expect(render().find(node => node.type === "Avatar")).toBeUndefined();
});
