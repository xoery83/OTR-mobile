import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountManagementScreen } from "@/components/AccountManagementScreen";

const state = vi.hoisted(() => ({
  slots: [] as unknown[], setters: [] as ((next: unknown) => void)[], cursor: 0,
  focusCursor: 0, effectCursor: 0, callbackCursor: 0,
  callbacks: [] as (() => unknown)[],
  effectDeps: [] as unknown[][],
  callbackDeps: new WeakMap<() => unknown, unknown[]>(),
  focusDeps: [] as unknown[][],
  cleanup: [] as (void | (() => void))[],
  scheduled: [] as (() => void)[],
  generation: 4,
  readAdoptedSession: vi.fn(),
  readPending: vi.fn(), activateSession: vi.fn(), push: vi.fn(), stageSignIn: vi.fn(),
  alert: vi.fn(), removeLocalAccount: vi.fn(), listAccounts: vi.fn(), switchAccount: vi.fn(), dispatch: vi.fn(), back: vi.fn(), replace: vi.fn(), dismissTo: vi.fn(), returnTo: undefined as string | undefined, mode: undefined as string | undefined,
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useCallback: (callback: () => unknown, deps: unknown[]) => {
    const i = state.callbackCursor++;
    const previous = state.callbacks[i];
    const prior = previous && state.callbackDeps.get(previous);
    if (prior && deps.every((value, j) => Object.is(value, prior[j]))) return previous;
    state.callbacks[i] = callback;
    state.callbackDeps.set(callback, deps);
    return callback;
  },
  useEffect(effect: () => unknown, deps: unknown[]) {
    const i = state.effectCursor++;
    const prior = state.effectDeps[i];
    if (!prior || deps.some((value, j) => !Object.is(value, prior[j]))) {
      state.effectDeps[i] = deps;
      state.scheduled.push(() => { effect(); });
    }
  },
  useEffectEvent: (value: unknown) => value,
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useMemo: (factory: () => unknown) => factory(),
  useRef: (current: unknown) => (state.slots[state.cursor++] ??= { current }),
  useState(initial: unknown) {
    const i = state.cursor++;
    if (!(i in state.slots)) state.slots[i] = initial;
    const set = state.setters[i] ??= (next: unknown) => {
      state.slots[i] = typeof next === "function" ? next(state.slots[i]) : next;
    };
    return [state.slots[i], set];
  },
}));
vi.mock("react-native", () => ({
  Alert: { alert: state.alert }, ActivityIndicator: "ActivityIndicator", KeyboardAvoidingView: "KeyboardAvoidingView",
  Pressable: "Pressable", ScrollView: "ScrollView", Text: "Text", View: "View", Platform: { OS: "ios" },
}));
vi.mock("expo-router", () => ({
  router: { push: state.push, replace: state.replace, dismissTo: state.dismissTo, canGoBack: () => true, back: state.back },
  useNavigationContainerRef: () => ({
    dispatch: state.dispatch,
    getRootState: () => ({ key: "expo-root", routes: [{
      name: "__root",
      state: { key: "app-stack", routes: [{ name: "(tabs)" }, { name: "trip-home" }] },
    }] }),
  }),
  useLocalSearchParams: () => ({ returnTo: state.returnTo, mode: state.mode }), useNavigation: () => ({ isFocused: () => true }),
  useFocusEffect(effect: () => void | (() => void)) {
    const i = state.focusCursor++;
    const prior = state.focusDeps[i];
    const deps = state.callbackDeps.get(effect)!;
    if (!prior || deps.some((value, j) => !Object.is(value, prior[j]))) {
      state.focusDeps[i] = deps;
      state.scheduled.push(() => {
        state.cleanup[i]?.();
        state.cleanup[i] = effect();
      });
    }
  },
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation, subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/features/auth/AccountLoginMethods", () => ({ AccountLoginMethods: "AccountLoginMethods" }));
vi.mock("@/data/auth/authRepository", () => ({
  listLocalAccounts: state.listAccounts, removeLocalAccount: state.removeLocalAccount,
  readAdoptedLocalSession: state.readAdoptedSession,
}));
vi.mock("@/data/auth/defaultAccountSwitchCoordinator", () => ({ createDefaultAccountSwitchCoordinator: () => ({
  activateSession: state.activateSession, switchAccount: state.switchAccount,
}) }));
vi.mock("@/data/auth/devAccountAuthentication", () => ({ authenticateDevAccount: vi.fn() }));
vi.mock("@/data/auth/pendingGuestAdoption", () => ({ readPendingGuestAdoption: state.readPending }));
vi.mock("@/features/auth/hostedSignIn", () => ({ hostedSignInEnabled: true, readSignIn: () => undefined, stageSignIn: state.stageSignIn, releaseSignIn: vi.fn() }));
vi.mock("@/features/auth/EmailOtpSignIn", () => ({ EmailOtpSignIn: "OtpSignIn" }));
vi.mock("@/features/auth/GuestAdoptionPanel", () => ({ GuestAdoptionPanel: "GuestAdoptionPanel" }));
vi.mock("@/data/repositories/defaultLedgerReportingRepository", () => ({ getDefaultLedgerReportingRepository: vi.fn() }));
vi.mock("@/data/repositories/defaultAccountProfileRepository", () => ({ readLocalAccountDisplayName: async () => null }));
vi.mock("@/ui/theme", () => ({ useUiTheme: () => ({}), useThemedStyles: () => ({}) }));
vi.mock("@/ui/locale", () => ({ t: (key: string, values?: { name?: string }) => key === "account.removeBody" ? values?.name : key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
vi.mock("@/ui/domainLabels", () => ({ systemMessage: (value: string) => value }));
vi.mock("@/ui/forms", () => ({ UiTextInput: "TextInput" }));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiSection: "Section", UiText: "Text" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));

const nodes = (value: any): any[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
const render = (authBoundary = true, finishEmbeddedSignIn?: () => void) => { state.cursor = state.focusCursor = state.effectCursor = state.callbackCursor = 0; return nodes(AccountManagementScreen({ authBoundary, finishEmbeddedSignIn })); };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const loadFocused = async (authBoundary = true, finishEmbeddedSignIn?: () => void) => {
  render(authBoundary, finishEmbeddedSignIn);
  state.scheduled.splice(0).forEach((run) => run());
  await tick();
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.clearAllMocks();
  state.generation = 4;
  state.returnTo = undefined;
  state.mode = undefined;
  state.listAccounts.mockResolvedValue([]);
  state.readAdoptedSession.mockResolvedValue(null);
  state.callbacks = [];
  state.slots = []; state.setters = []; state.focusDeps = []; state.effectDeps = []; state.cleanup = []; state.scheduled = [];
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.stubGlobal("__DEV__", false);
});

it("keeps remembered accounts out of production account management", async () => {
  const active = { userId: "active-account", displayName: "Active", active: true };
  const remembered = { userId: "remembered-account", displayName: "Remembered", email: "qa@example.test", active: false };
  state.listAccounts.mockResolvedValue([active, remembered]);

  await loadFocused(false);
  const tree = render(false);
  expect(tree.filter((node) => node.props.account).map((node) => node.props.account)).toEqual([active]);
  expect(tree.some((node) => node.props.label === "account.addLogin")).toBe(true);
  expect(tree.some((node) => node.props.label === "account.signout")).toBe(true);
  expect(state.removeLocalAccount).not.toHaveBeenCalled();
});

it("shows only the same-generation verified current-provider email in the account header", async () => {
  const userId = "active-account";
  state.listAccounts.mockResolvedValue([{ userId, displayName: "Person", email: "old@example.test", active: true }]);
  state.readAdoptedSession.mockResolvedValue({ identity: { userId }, signInMethod: "google" });
  await loadFocused(false);
  const activeRow = () => render(false).find((node) => node.props.account?.userId === userId);
  expect(activeRow().props).toMatchObject({ emailLabel: null, signInLabel: "account.methodGoogle" });
  const methods = render(false).find((node) => node.type === "AccountLoginMethods");
  const snapshot = { methods: ["google"], currentMethod: "google", currentMethodEmail: "verified@example.test" };
  methods.props.onSnapshot({ generation: state.generation - 1, snapshot });
  expect(activeRow().props.emailLabel).toBeNull();
  methods.props.onSnapshot({ generation: state.generation, snapshot });
  expect(activeRow().props).toMatchObject({ emailLabel: "v•••@example.test", signInLabel: "account.methodGoogle" });
});

it("removes only the confirmed inactive account from the developer account list", async () => {
  vi.stubGlobal("__DEV__", true);
  const active = { userId: "active-account", displayName: "Active", email: "remembered-CA@example.test", active: true };
  const remembered = { userId: "remembered-account", displayName: "remembered-A", email: "remembered-A@example.test", active: false };
  const other = { userId: "other-remembered-account", displayName: "remembered-B", email: "remembered-B@example.test", active: false };
  state.listAccounts.mockResolvedValue([active, remembered, other]);
  state.removeLocalAccount.mockImplementationOnce(async () => {
    state.listAccounts.mockResolvedValue([active, other]);
  });
  await loadFocused(false);
  const row = render(false).find((node) => node.props.account?.userId === remembered.userId);
  expect(row.props.onPress).toBeTypeOf("function");
  const content = nodes(row.type(row.props));
  expect(content.filter((node) => node.props.children === "r•••-A@example.test")).toHaveLength(1);
  expect(content.some((node) => node.props.children === "common.currentAccount")).toBe(false);
  row.props.onRemove();
  expect(state.removeLocalAccount).not.toHaveBeenCalled();
  expect(state.alert).toHaveBeenCalledWith("account.removeQuestion", "r•••-A@example.test", expect.any(Array));

  state.alert.mock.lastCall?.[2].find((button: { style: string }) => button.style === "destructive").onPress();
  await tick();

  expect(state.removeLocalAccount).toHaveBeenCalledExactlyOnceWith(remembered.userId);
  expect(render(false).filter((node) => node.props.account).map((node) => node.props.account)).toEqual([active, other]);
  expect(state.switchAccount).not.toHaveBeenCalled();
});

it.each([
  ["/trip-invitations/link?pending=account", true],
  ["/trip-invitations/link?requestId=private", false],
  ["/trip-invitations/request?tripId=00008140-001c-4980-8619-b6994ede4599&inviteId=4e3e7cff-45d2-4abc-9ee4-edd0b4d01cf7", true],
  ["/trip-invitations/request?tripId=00008140-001c-4980-8619-b6994ede4599&inviteId=4e3e7cff-45d2-4abc-9ee4-edd0b4d01cf7&token=private", false],
])("returns from an Account switch to %s only through an allowed route", async (returnTo, allowed) => {
  vi.stubGlobal("__DEV__", true);
  state.returnTo = returnTo;
  state.listAccounts.mockResolvedValue([{ userId: "remembered-account", displayName: "Remembered", email: null, active: false }]);
  await loadFocused();
  const row = render().find((node) => node.props.account?.userId === "remembered-account");
  row.props.onPress();
  await tick();
  expect(state.switchAccount).toHaveBeenCalledExactlyOnceWith("remembered-account");
  if (allowed) {
    expect(state.dismissTo).toHaveBeenCalledExactlyOnceWith(returnTo);
    expect(state.replace).not.toHaveBeenCalled();
  } else {
    expect(state.replace).toHaveBeenCalledExactlyOnceWith("/");
    expect(state.dismissTo).not.toHaveBeenCalled();
  }
});

it.each([true, false])("rechecks original Guest recovery from Account (published=%s)", async (published) => {
  const pending = { session: { identity: { userId: "original-account" } }, generation: 4, resumePublishedCapture: true };
  state.readPending.mockRejectedValueOnce(Error("GUEST_CAPTURE_CANCELLATION_OUTCOME_UNKNOWN"))
    .mockImplementationOnce(async (signal: AbortSignal) => published ? { ...pending, signal } : null);
  await loadFocused();
  const tree = render();
  const retry = tree.find((node) => node.props.label === "auth.adoptionRetry");
  expect(retry).toBeDefined();
  expect(tree.some((node) => node.props.label === "account.addLogin")).toBe(true);
  retry.props.onPress();
  retry.props.onPress();
  await loadFocused();
  expect(state.readPending).toHaveBeenCalledTimes(2);
  const recovery = render().find((node) => node.type === "GuestAdoptionPanel");
  if (published) expect(recovery?.props).toMatchObject(pending);
  else expect(recovery).toBeUndefined();
  await loadFocused();
  expect(state.stageSignIn).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
});


it("discards a delayed failure after the focused Account generation changes", async () => {
  let rejectOriginal!: (error: Error) => void;
  state.readPending
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOriginal = reject; }))
    .mockResolvedValueOnce(null);
  await loadFocused();
  state.generation++;
  await loadFocused();
  rejectOriginal(Error("Account changed"));
  await tick();
  expect(state.readPending).toHaveBeenCalledTimes(2);
  expect(render().some((node) => node.props.label === "auth.adoptionRetry")).toBe(false);
});


it("lets the original adoption panel finish a Session transition it started", async () => {
  const pending = { session: { identity: { userId: "original-account" } }, generation: 4, resumePublishedCapture: true };
  state.readPending.mockImplementationOnce(async (signal: AbortSignal) => ({ ...pending, signal }));
  let release!: () => void;
  state.activateSession.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
  await loadFocused();
  const panel = render().find((node) => node.type === "GuestAdoptionPanel");
  const completion = panel.props.onComplete(pending.session, pending.generation);
  state.generation++;
  await loadFocused();
  expect(render().find((node) => node.type === "GuestAdoptionPanel")?.props).toMatchObject(pending);
  expect(state.readPending).toHaveBeenCalledOnce();
  release();
  await completion;
  expect(state.activateSession).toHaveBeenCalledExactlyOnceWith(pending.session, pending.generation, panel.props.signal);
});

it("retires an idle Guest panel after an external Account generation change", async () => {
  const pending = { session: { identity: { userId: "original-account" } }, generation: 4, resumePublishedCapture: true };
  state.readPending.mockImplementationOnce(async (signal: AbortSignal) => ({ ...pending, signal }))
    .mockResolvedValueOnce(null);
  await loadFocused();
  expect(render().some((node) => node.type === "GuestAdoptionPanel")).toBe(true);
  state.generation++;
  await loadFocused();
  expect(render().some((node) => node.type === "GuestAdoptionPanel")).toBe(false);
  expect(state.readPending).toHaveBeenCalledTimes(2);
});

it("runs one current-scope recovery read after Session activation advances generation and fails", async () => {
  const pending = { session: { identity: { userId: "original-account" } }, generation: 4, resumePublishedCapture: true };
  state.readPending.mockImplementationOnce(async (signal: AbortSignal) => ({ ...pending, signal }))
    .mockImplementationOnce(async (signal: AbortSignal) => ({ ...pending, generation: 5, signal }));
  let rejectActivation!: (error: Error) => void;
  state.activateSession.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectActivation = reject; }));
  await loadFocused();
  const panel = render().find((node) => node.type === "GuestAdoptionPanel");
  const completion = panel.props.onComplete(pending.session, pending.generation);
  state.generation++;
  await loadFocused();
  expect(state.readPending).toHaveBeenCalledOnce();
  rejectActivation(Error("activation failed"));
  await expect(completion).rejects.toThrow("activation failed");
  await loadFocused();
  expect(state.readPending).toHaveBeenCalledTimes(2);
  expect(render().find((node) => node.type === "GuestAdoptionPanel")?.props.generation).toBe(5);
});

it.each([
  ["/trip-invitations/link?pending=account", "invite-sign-in", true],
  ["/trip-invitations/link?pending=account", undefined, false],
  ["/trip-invitations/link?requestId=private", "invite-sign-in", false],
])("opens unified sign-in from the approved invitation CTA only (%s, %s)", async (returnTo, mode, opens) => {
  state.returnTo = returnTo;
  state.mode = mode;
  state.stageSignIn.mockReturnValue("test-invocation");
  state.readPending.mockResolvedValue(null);
  await loadFocused(false);
  await loadFocused(false);
  if (!opens) {
    expect(state.push).not.toHaveBeenCalled();
    return;
  }
  expect(state.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/account-sign-in", params: { invocation: "test-invocation" },
  });
  expect(state.stageSignIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ historyContext: "ordinary" }));
  const [{ authenticate }] = state.stageSignIn.mock.calls[0];
  state.activateSession.mockImplementationOnce(async () => { state.generation++; });
  const result = await authenticate({ identity: { userId: "test-account" } }, 4, new AbortController().signal);
  result.apply();
  await tick();
  expect(state.dismissTo).toHaveBeenCalledExactlyOnceWith(returnTo);
});


it("hosts sign-in directly above its embedded caller and closes into the same screen", async () => {
  const finish = vi.fn();
  state.stageSignIn.mockReturnValue("embedded-invocation");
  state.readPending.mockResolvedValue(null);
  await loadFocused(false, finish);
  await loadFocused(false, finish);
  expect(render(false, finish)).toEqual([]);
  expect(state.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/account-sign-in", params: { invocation: "embedded-invocation" },
  });
  const [{ authenticate }] = state.stageSignIn.mock.calls[0];
  state.activateSession.mockImplementationOnce(async () => { state.generation++; });
  const result = await authenticate({ identity: { userId: "test-account" } }, 4, new AbortController().signal);
  result.apply();
  await tick();
  expect(finish).toHaveBeenCalledOnce();
  expect(state.dispatch).not.toHaveBeenCalled();
  expect(state.dismissTo).not.toHaveBeenCalled();
  expect(state.replace).not.toHaveBeenCalled();
});

it.each([
  ["new-account", true],
  ["active-account", false],
])("returns after provider sign-in for %s without carrying another Account's Trip route", async (userId, reset) => {
  state.listAccounts.mockResolvedValue([{ userId: "active-account", displayName: "Active", active: true }]);
  state.readPending.mockResolvedValue(null);
  state.stageSignIn.mockReturnValue("add-account-invocation");
  await loadFocused(false);
  const add = render(false).find((node) => node.props.label === "account.addLogin");
  add.props.onPress();
  const [{ authenticate }] = state.stageSignIn.mock.calls[0];
  state.activateSession.mockImplementationOnce(async () => { state.generation++; });
  const result = await authenticate({ identity: { userId }, signInMethod: "google" }, 4, new AbortController().signal);
  expect(state.dispatch).not.toHaveBeenCalled();
  result.apply();
  await tick();
  if (reset) {
    expect(state.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "RESET",
      target: "app-stack",
      payload: {
        index: 0,
        routes: [{ name: "(tabs)", params: { screen: "trip", params: { view: "trips" } } }],
      },
    });
    expect(state.back).not.toHaveBeenCalled();
  } else {
    expect(state.dispatch).not.toHaveBeenCalled();
    expect(state.back).toHaveBeenCalledOnce();
  }
});

it("opens Profile from the active Manage Account row and rejects a stale tap", async () => {
  const active = { userId: "active-account", displayName: "Active", active: true };
  state.listAccounts.mockResolvedValue([active]);
  await loadFocused(false);
  const row = render(false).find((node) => node.props.account === active);
  const button = nodes(row.type(row.props)).find((node) => node.props.accessibilityRole === "button");

  button.props.onPress();
  expect(state.push).toHaveBeenCalledExactlyOnceWith("/profile");
  state.generation += 1;
  button.props.onPress();
  expect(state.push).toHaveBeenCalledTimes(1);
});
