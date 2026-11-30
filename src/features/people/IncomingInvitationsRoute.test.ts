import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import IncomingInvitationsRoute from "../../../app/directed-invitations";
import { createIncomingInvitationSelection } from "@/data/repositories/incomingInvitationSelection";
import { captureAccountScope } from "@/data/auth/accountRequestContext";

const run = vi.hoisted(() => ({
  accountId: "", generation: 3, cursor: 0, hooks: [] as any[],
  deps: undefined as unknown[] | undefined, effect: undefined as (() => void) | undefined,
  cleanup: undefined as (() => void) | undefined,
  ports: vi.fn(), push: vi.fn(),
  focused: true, onFocus: undefined as (() => void) | undefined,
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
  useFocusEffect: (onFocus: () => void) => { run.onFocus = onFocus; },
}));
vi.mock("react-native", () => ({ ScrollView: "ScrollView" }));
vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: async () => run.accountId,
  readNativeDirectedInvitePorts: run.ports,
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => run.generation, subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "Text", UiSection: "Section" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
const nodes = (value: any): any[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
const render = () => { run.cursor = 0; return nodes(IncomingInvitationsRoute()); };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const effects = async () => { const effect = run.effect; run.effect = undefined; effect?.(); await tick(); };
beforeEach(() => {
  run.accountId = randomUUID(); run.generation = 3; run.cursor = 0; run.hooks = []; run.deps = undefined;
  run.effect = undefined; run.cleanup = undefined; run.ports.mockReset(); run.push.mockReset();
  run.focused = true; run.onFocus = undefined;
});
it("restores selected navigation after Back and can list new invitations without touching UNKNOWN", async () => {
  const scope = await captureAccountScope(async () => run.accountId);
  const rows = new Map<string, string>([["original-unknown-checkpoint", "same-original-operation-bytes"]]);
  const storage = { getItem: async (key: string) => rows.get(key) ?? null,
    setItem: async (key: string, value: string) => { rows.set(key, value); }, deleteItem: async (key: string) => { rows.delete(key); } };
  const selection = createIncomingInvitationSelection(storage, async () => run.accountId);
  const old = { tripId: randomUUID(), inviteId: randomUUID() }, next = { tripId: randomUUID(), inviteId: randomUUID() };
  await selection.select(scope, old);
  const incoming = vi.fn(async () => ({ invitations: [next] }));
  run.ports.mockResolvedValue({ selection, reader: { incoming } });
  render(); await effects();
  let tree = render();
  expect(incoming).not.toHaveBeenCalled();
  tree.find((node) => node.props.label === "people.directedInvite.all").props.onPress();
  await tick(); render(); await effects(); tree = render();
  expect(incoming).toHaveBeenCalledOnce();
  expect(rows.get("original-unknown-checkpoint")).toBe("same-original-operation-bytes");
  tree.find((node) => node.props.label === "people.directedClaim.title").props.onPress();
  await tick();
  expect(run.push).toHaveBeenCalledWith({ pathname: "/pending-claim", params: next });
  expect(rows.get("original-unknown-checkpoint")).toBe("same-original-operation-bytes");
});
it("does not navigate after the selected Account changes during selection", async () => {
  let finish!: () => void;
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  run.ports.mockResolvedValue({ selection: {
    open: async (scope: unknown) => ({ scope, selected: null, invitations: [reference] }),
    select: () => new Promise<void>((resolve) => { finish = resolve; }),
  } });
  render(); await effects();
  render().find((node) => node.props.label === "people.directedClaim.title").props.onPress();
  await tick();
  run.accountId = randomUUID(); run.generation++; render();
  finish(); await tick();
  expect(run.push).not.toHaveBeenCalled();
});

it("shows a failed inbox read separately from a pending retry and a verified empty response", async () => {
  let finish!: (value: { selected: null; invitations: [] }) => void;
  const open = vi.fn()
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  run.ports.mockResolvedValue({ selection: { open } });
  const retry = (tree: ReturnType<typeof render>) =>
    tree.find((node) => node.props.label === "people.directedInvite.reload");
  const message = (tree: ReturnType<typeof render>) =>
    tree.find((node) => node.type === "Text").props.children;

  render(); await effects();
  expect(message(render())).toBe("people.directedInvite.unavailable");
  retry(render()).props.onPress();
  expect(message(render())).toBe("people.directedInvite.loading");
  expect(retry(render()).props.disabled).toBe(true);
  await effects();
  finish({ selected: null, invitations: [] });
  await tick();
  expect(message(render())).toBe("people.directedInvite.incomingEmpty");
  expect(retry(render()).props.disabled).toBe(false);
});

it("keeps a delayed old selection from navigating after a retry fails on the same Account", async () => {
  let finishSelection!: () => void;
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  const select = vi.fn(() => new Promise<void>((resolve) => { finishSelection = resolve; }));
  run.ports.mockResolvedValue({ selection: {
    open: vi.fn()
      .mockResolvedValueOnce({ selected: null, invitations: [reference] })
      .mockRejectedValueOnce(new Error("unavailable")),
    select,
  } });
  render(); await effects();
  const tree = render();
  tree.find((node) => node.props.label === "people.directedClaim.title").props.onPress();
  await tick();
  expect(select).toHaveBeenCalledOnce();
  tree.find((node) => node.props.label === "people.directedInvite.reload").props.onPress();
  render(); await effects(); render();
  finishSelection();
  await tick();
  expect(run.push).not.toHaveBeenCalled();
});

it("does not expose or reopen old invitations after a failed refresh", async () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  const select = vi.fn();
  const open = vi.fn()
    .mockResolvedValueOnce({ selected: null, invitations: [reference] })
    .mockRejectedValueOnce(Error("unavailable"));
  run.ports.mockResolvedValue({ selection: { open, select } });
  render(); await effects();
  const list = render();
  const staleButton = list.find((node) => node.props.label === "people.directedClaim.title");
  list.find((node) => node.props.label === "people.directedInvite.reload").props.onPress();
  render(); await effects();
  const failed = render();
  expect(failed.find((node) => node.props.label === "people.directedClaim.title")).toBeUndefined();
  staleButton.props.onPress();
  await tick();
  expect(select).not.toHaveBeenCalled();
  expect(run.push).not.toHaveBeenCalled();
});

it("opens one confirmation until the inbox refocuses", async () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  let finish!: () => void;
  const select = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  run.ports.mockResolvedValue({ selection: {
    open: async () => ({ selected: null, invitations: [reference] }), select,
  } });
  render(); await effects();
  const button = render().find((node) => node.props.label === "people.directedClaim.title");
  button.props.onPress();
  button.props.onPress();
  await tick();
  expect(select).toHaveBeenCalledOnce();
  finish();
  await tick();
  expect(run.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/pending-claim", params: reference });
  button.props.onPress();
  await tick();
  expect(select).toHaveBeenCalledOnce();
  run.focused = false;
  button.props.onPress();
  await tick();
  expect(select).toHaveBeenCalledOnce();
  run.focused = true;
  run.onFocus?.();
  render(); await effects();
  render().find((node) => node.props.label === "people.directedClaim.title").props.onPress();
  await tick();
  expect(select).toHaveBeenCalledTimes(2);
  finish();
  await tick();
  expect(run.push).toHaveBeenCalledTimes(2);
});

it("does not publish a selection that finishes after an intervening focus change", async () => {
  const reference = { tripId: randomUUID(), inviteId: randomUUID() };
  let finish!: () => void;
  const select = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  run.ports.mockResolvedValue({ selection: {
    open: async () => ({ selected: null, invitations: [reference] }), select,
  } });
  render(); await effects();
  render().find((node) => node.props.label === "people.directedClaim.title").props.onPress();
  await tick();
  run.focused = false;
  run.focused = true;
  run.onFocus?.();
  finish();
  await tick();
  expect(run.push).not.toHaveBeenCalled();
});

it("restores the selected reference on return and can list the remaining invitations", async () => {
  const rows = new Map<string, string>();
  const selection = createIncomingInvitationSelection({
    getItem: async (key) => rows.get(key) ?? null,
    setItem: async (key, value) => { rows.set(key, value); },
    deleteItem: async (key) => { rows.delete(key); },
  }, async () => run.accountId);
  const first = { tripId: randomUUID(), inviteId: randomUUID() };
  const second = { tripId: randomUUID(), inviteId: randomUUID() };
  const incoming = vi.fn()
    .mockResolvedValueOnce({ invitations: [first, second] })
    .mockResolvedValueOnce({ invitations: [second] });
  run.ports.mockResolvedValue({ selection, reader: { incoming } });
  render(); await effects();
  const confirmButtons = () => render().filter((node) => node.props.label === "people.directedClaim.title");
  expect(confirmButtons()).toHaveLength(2);
  confirmButtons()[0].props.onPress();
  await tick();
  run.onFocus?.();
  render(); await effects();
  expect(confirmButtons()).toHaveLength(1);
  expect(confirmButtons()[0].key).toBe(first.inviteId);
  render().find((node) => node.props.label === "people.directedInvite.all").props.onPress();
  await tick(); render(); await effects();
  expect(confirmButtons()[0].key).toBe(second.inviteId);
});
