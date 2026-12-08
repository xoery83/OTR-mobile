import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import IncomingInvitationsRoute from "../../../app/trip-invitations/index";
import { createIncomingInvitationSelection } from "@/data/repositories/incomingInvitationSelection";
import { captureAccountScope } from "@/data/auth/accountRequestContext";

const run = vi.hoisted(() => ({
  accountId: "", generation: 3, cursor: 0, hooks: [] as any[],
  deps: undefined as unknown[] | undefined, effect: undefined as (() => void) | undefined,
  cleanup: undefined as (() => void) | undefined,
  ports: vi.fn(), push: vi.fn(), refresh: vi.fn(),
  focused: true,
  view: null as null | { generation: number; phase: string; pending: ({ tripId: string; inviteId: string })[]; continuation?: { tripId: string; inviteId: string } },
}));
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useState(initial: unknown) {
    const i = run.cursor++;
    if (!(i in run.hooks)) run.hooks[i] = initial;
    return [run.hooks[i], (value: any) => { run.hooks[i] = typeof value === "function" ? value(run.hooks[i]) : value; }];
  },
  useRef(initial: unknown) {
    const i = run.cursor++;
    return (run.hooks[i] ??= { current: initial });
  },
  useLayoutEffect(effect: () => void) { effect(); },
  useEffect(effect: () => () => void, deps: unknown[]) {
    if (!run.deps || deps.some((value, i) => value !== run.deps![i])) {
      run.deps = deps;
      run.effect = () => { run.cleanup?.(); run.cleanup = effect(); };
    }
  },
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
}));
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  router: { push: run.push },
  useNavigation: () => ({ isFocused: () => run.focused }),
  useLocalSearchParams: () => ({}),
}));
vi.mock("react-native", () => ({ View: "View", StyleSheet: { create: (value: unknown) => value } }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({ accent: "accent", textSecondary: "secondary" }) }));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetRoutePanel" }));
vi.mock("@/ui/forms", () => ({ UiFormRow: "Row" }));
vi.mock("@/data/operations/tripInvitations", () => ({ readTripInvitations: () => run.view, refreshTripInvitations: run.refresh }));
vi.mock("./useTripInvitations", () => ({ useTripInvitations: () => run.view }));
vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: async () => run.accountId,
  readNativeDirectedInvitePorts: run.ports,
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => run.generation, subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "Text", UiSection: "Section" }));
vi.mock("@/ui/locale", () => ({
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key}:${Object.values(params).join(",")}` : key,
  formatUiDate: (date: Date) => date.toISOString(),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
const nodes = (value: any): any[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
const expiresAt = "2026-12-23T02:34:00.000Z";
const render = () => { run.cursor = 0; return nodes(IncomingInvitationsRoute()); };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const effects = async () => { const effect = run.effect; run.effect = undefined; effect?.(); await tick(); };
beforeEach(() => {
  run.accountId = randomUUID(); run.generation = 3; run.cursor = 0; run.hooks = []; run.deps = undefined;
  run.effect = undefined; run.cleanup = undefined; run.ports.mockReset(); run.push.mockReset();
  run.focused = true; run.view = null; run.refresh.mockReset();
});

it("shows one canonical title, no manual recheck and no actionable rows when empty", () => {
  run.view = { generation: 3, pending: [], phase: "ready" };
  const tree = render();
  expect(tree.filter((node) => node.type === "SheetRoutePanel")).toMatchObject([
    { props: { title: "people.directedInvite.tripInvitations" } },
  ]);
  expect(tree.find((node) => node.type === "StackScreen")?.props.options.headerShown).toBe(false);
  expect(tree.some((node) => node.type === "Row" || node.type === "Button")).toBe(false);
  expect(tree.some((node) => node.props.children === "people.directedInvite.incomingEmpty")).toBe(true);
});

it("opens the selected verified invitation through the sheet child route", async () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  run.view = { generation: 3, phase: "ready", pending: [reference] };
  const rows = new Map<string, string>();
  const selection = createIncomingInvitationSelection({
    getItem: async (key) => rows.get(key) ?? null,
    setItem: async (key, value) => { rows.set(key, value); },
    deleteItem: async (key) => { rows.delete(key); },
  }, async () => run.accountId);
  run.ports.mockResolvedValue({
    selection,
    reader: { invitation: async () => ({ invitation: { ...reference, status: "PENDING", tripName: "Known trip", personName: "Known traveler", expiresAt } }) },
  });
  render(); await effects();
  const row = render().find((node) => node.type === "Row");
  expect(row.props).toMatchObject({
    label: "Known trip", variant: "action", compact: true,
    value: `people.directedAccountJoin.joiningAs:Known traveler\npeople.directedInvite.pendingUntil:${expiresAt}`,
  });
  row.props.onPress();
  await tick();
  expect(run.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/trip-invitations/request", params: reference });
  expect(await selection.read(await captureAccountScope(async () => run.accountId))).toEqual(reference);
});

it("does not navigate or resurrect a row if refresh invalidates selection", async () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  run.view = { generation: 3, phase: "ready", pending: [reference] };
  const selectionRead = Promise.withResolvers<null>();
  const select = vi.fn();
  run.ports.mockResolvedValue({
    selection: { read: () => selectionRead.promise, select },
    reader: { invitation: async () => ({ invitation: { ...reference, status: "PENDING", tripName: "Known trip", personName: "Known traveler", expiresAt } }) },
  });
  render(); await effects();
  render().find((node) => node.type === "Row").props.onPress();
  await tick();
  run.view = { generation: 3, phase: "ready", pending: [] };
  selectionRead.resolve(null);
  await tick();
  expect(render().some((node) => node.type === "Row")).toBe(false);
  expect(select).not.toHaveBeenCalled();
  expect(run.push).not.toHaveBeenCalled();
});

it("offers a clearly labeled continuation instead of silently opening another invitation", async () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  const previous = { tripId: randomUUID(), inviteId: randomUUID() };
  run.view = { generation: 3, phase: "ready", pending: [reference] };
  const select = vi.fn();
  run.ports.mockResolvedValue({
    selection: { read: async () => previous, select },
    attempts: { readResolution: async () => ({ original: { kind: "SUBMIT_PENDING_CLAIM", inviteId: previous.inviteId }, receipt: null, rejection: null }) },
    reader: { invitation: async () => ({ invitation: { ...reference, status: "PENDING", tripName: "New trip", personName: "Traveler", expiresAt } }) },
  });
  render(); await effects();
  render().find((node) => node.props.label === "New trip").props.onPress();
  await tick();
  expect(run.push).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  render().find((node) => node.props.label === "people.pendingClaim.continuePrevious").props.onPress();
  expect(run.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/trip-invitations/request", params: previous });
});

it("offers an inline retry only after an invitation detail read fails", async () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  run.view = { generation: 3, phase: "ready", pending: [reference] };
  run.ports.mockResolvedValue({
    reader: { invitation: async () => { throw new Error("temporarily unavailable"); } },
  });
  expect(render().some((node) => node.props.label === "people.directedInvite.reload")).toBe(false);
  await effects();
  render().find((node) => node.props.label === "people.directedInvite.reload").props.onPress();
  expect(run.refresh).toHaveBeenCalledOnce();
});

it("keeps an original directed acceptance reachable after the server consumes its invitation", () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  run.view = { generation: 3, phase: "unavailable", pending: [], continuation: reference };
  const tree = render();
  expect(tree.some(node => node.props.children === "people.directedInvite.incomingEmpty")).toBe(false);
  tree.find(node => node.props.label === "people.pendingClaim.continuePrevious").props.onPress();
  expect(run.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/trip-invitations/request", params: reference });
});
