import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestAdoptionPanel } from "./GuestAdoptionPanel";
const s = vi.hoisted(() => ({
  values: [] as unknown[],
  refs: [] as { current: unknown }[],
  cursor: 0,
  refCursor: 0,
  effects: [] as (() => unknown)[],
  prepare: vi.fn(),
  principal: vi.fn(),
  session: vi.fn(),
  prevent: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (value: unknown) => (s.refs[s.refCursor++] ??= { current: value }),
  useState: (value: unknown) => {
    const index = s.cursor++;
    if (index >= s.values.length) s.values[index] = value;
    return [
      s.values[index],
      (next: unknown) => {
        s.values[index] = next;
      },
    ];
  },
  useEffect: (fn: () => unknown) => s.effects.push(fn),
}));
vi.mock("expo-router/react-navigation", () => ({ usePreventRemove: s.prevent }));
vi.mock("@/data/auth/guestInertCaptureAdoption", () => ({
  prepareGuestInertCaptureAdoption: s.prepare,
}));
vi.mock("@/data/auth/authRepository", () => ({
  readCommittedLocalPrincipal: s.principal,
  readCommittedLocalSession: s.session,
}));
vi.mock("@/ui/controls", () => ({
  UiSection: "Section",
  UiText: "Text",
  UiButton: "Button",
}));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
const session = {
  identity: { userId: "target", displayName: "", email: null },
  accessToken: "local-fixture",
  refreshToken: "local-fixture",
  expiresAt: "2099-01-01T00:00:00Z",
};
type Node = { props: Record<string, any> };
const nodes = (v: any): Node[] =>
  Array.isArray(v) ? v.flatMap(nodes) : v?.props ? [v, ...nodes(v.props.children)] : [];
const makeProps = () => ({
  session,
  generation: getAccountGeneration(),
  signal: new AbortController().signal,
  onComplete: vi.fn(async () => {}),
  onFinished: vi.fn(),
  onCancel: vi.fn(),
  onBusyChange: vi.fn(),
});
let props: Parameters<typeof GuestAdoptionPanel>[0];
afterEach(() => vi.unstubAllGlobals());
function render() {
  s.cursor = s.refCursor = 0;
  s.effects = [];
  return nodes(GuestAdoptionPanel(props));
}
function press(label: string) {
  render()
    .find((n) => n.props.label === label)!
    .props.onPress();
}
beforeEach(() => {
  vi.resetAllMocks();
  s.values = [];
  s.refs = [];
  props = makeProps();
  s.principal.mockResolvedValue({ kind: "GUEST", localId: "guest" });
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
it("does not freeze or transfer any data before explicit Add trips confirmation", async () => {
  const cancel = vi.fn(async () => {}),
    publish = vi.fn();
  s.prepare.mockResolvedValue({ cancel, publish, canCancel: true });
  render();
  expect(s.prepare).not.toHaveBeenCalled();
  press("auth.adoptionCancel");
  await vi.waitFor(() => expect(props.onCancel).toHaveBeenCalledOnce());
  expect(s.prepare).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
  expect(props.onComplete).not.toHaveBeenCalled();
});
it("keeps the same attempt and cancellation intent after revocation UNKNOWN", async () => {
  const cancel = vi
      .fn()
      .mockRejectedValueOnce(Error("REVOCATION_UNKNOWN"))
      .mockResolvedValueOnce(undefined),
    publish = vi.fn();
  s.prepare.mockResolvedValue({ cancel, publish, canCancel: true });
  press("auth.adoptionCancel");
  await vi.waitFor(() =>
    expect(render().some((n) => n.props.accessibilityRole === "alert")).toBe(true),
  );
  expect(props.onCancel).not.toHaveBeenCalled();
  expect(s.prevent).toHaveBeenLastCalledWith(true, expect.any(Function));
  press("auth.adoptionRetryCancel");
  await vi.waitFor(() => expect(props.onCancel).toHaveBeenCalledOnce());
  expect(s.prepare).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(publish).not.toHaveBeenCalled();
});
it("returns a retired legacy attempt to normal sign-in without publishing or installing its old session", async () => {
  const cancel = vi.fn(async () => {}), publish = vi.fn();
  const onRestartSignIn = vi.fn();
  props = {
    ...props, onRestartSignIn,
    recoveredAttempt: { targetAccountId: session.identity.userId, cancel, publish, canCancel: true },
  };
  press("auth.adoptionRestart");
  await vi.waitFor(() => expect(onRestartSignIn).toHaveBeenCalledOnce());
  expect(cancel).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
  expect(props.onComplete).not.toHaveBeenCalled();
  expect(props.onCancel).not.toHaveBeenCalled();
});
it("locks dismissal during publication and navigates only after Session completion unlocks", async () => {
  let release!: () => void;
  const publish = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  s.prepare.mockResolvedValue({ publish, cancel: vi.fn(), canCancel: false });
  press("auth.adoptionAdd");
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  const current = render();
  expect(s.prevent).toHaveBeenLastCalledWith(true, expect.any(Function));
  expect(
    current.find((n) => n.props.label === "auth.adoptionCancel")!.props.disabled,
  ).toBe(true);
  release();
  await vi.waitFor(() =>
    expect(props.onComplete).toHaveBeenCalledWith(session, props.generation),
  );
  render();
  s.effects.forEach((effect) => effect());
  expect(s.prevent).toHaveBeenLastCalledWith(false, expect.any(Function));
  expect(props.onFinished).toHaveBeenCalledOnce();
});
it("retries an UNKNOWN publication with the retained attempt and no new OTP or preparation", async () => {
  const publish = vi
    .fn()
    .mockRejectedValueOnce(Error("UNKNOWN"))
    .mockResolvedValueOnce(undefined);
  s.prepare.mockResolvedValue({ publish, cancel: vi.fn(), canCancel: false });
  press("auth.adoptionAdd");
  await vi.waitFor(() =>
    expect(render().some((n) => n.props.accessibilityRole === "alert")).toBe(true),
  );
  press("auth.adoptionRetry");
  await vi.waitFor(() => expect(props.onComplete).toHaveBeenCalledOnce());
  expect(s.prepare).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledTimes(2);
});
it("renders cold recovery as Check status and cancels only through the recovered attempt", async () => {
  const cancel = vi.fn(async () => {}), publish = vi.fn();
  props.recoveredAttempt = { targetAccountId: "target", canCancel: true, cancel, publish };
  const tree = render();
  expect(tree.some((n) => n.props.label === "auth.adoptionRetry")).toBe(true);
  expect(s.prepare).not.toHaveBeenCalled();
  expect(s.prevent).toHaveBeenLastCalledWith(true, expect.any(Function));
  press("auth.adoptionCancel");
  await vi.waitFor(() => expect(props.onCancel).toHaveBeenCalledOnce());
  expect(cancel).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
  expect(s.prepare).not.toHaveBeenCalled();
});
it("opens non-cancellable cold recovery with only the original status action available", async () => {
  const cancel = vi.fn(), publish = vi.fn(async () => {});
  props.recoveredAttempt = { targetAccountId: "target", canCancel: false, cancel, publish };
  expect(render().find((node) => node.props.label === "auth.adoptionCancel")?.props.disabled).toBe(true);
  press("auth.adoptionCancel");
  expect(cancel).not.toHaveBeenCalled();
  expect(props.onCancel).not.toHaveBeenCalled();
  press("auth.adoptionRetry");
  await vi.waitFor(() => expect(props.onComplete).toHaveBeenCalledOnce());
  expect(publish).toHaveBeenCalledOnce();
  expect(s.prepare).not.toHaveBeenCalled();
});
it("offers the original publication recovery when a v2 cancellation loses to publication", async () => {
  const cancel = vi.fn(async () => { throw Error("GUEST_CAPTURE_PUBLICATION_WON"); });
  const publish = vi.fn(async () => {});
  props.recoveredAttempt = { targetAccountId: "target", canCancel: true, cancel, publish };
  press("auth.adoptionCancel");
  await vi.waitFor(() => expect(render().some((node) => node.props.label === "auth.adoptionRetry")).toBe(true));
  press("auth.adoptionRetry");
  await vi.waitFor(() => expect(props.onComplete).toHaveBeenCalledOnce());
  expect(cancel).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledOnce();
  expect(s.prepare).not.toHaveBeenCalled();
});
it("continues an original Capture publication through the normal coordinator only", async () => {
  props.resumePublishedCapture = true;
  const tree = render();
  expect(tree.find((node) => node.props.label === "auth.adoptionCancel")?.props.disabled).toBe(true);
  expect(s.prepare).not.toHaveBeenCalled();
  press("auth.adoptionCancel");
  expect(props.onCancel).not.toHaveBeenCalled();
  press("auth.adoptionRetry");
  await vi.waitFor(() =>
    expect(props.onComplete).toHaveBeenCalledWith(session, props.generation),
  );
  expect(s.prepare).not.toHaveBeenCalled();
});
it("resumes a retained same-Account Session through the ordinary coordinator without replaying Guest publication", async () => {
  const retained = { ...session, refreshToken: "refreshed-local-fixture" };
  s.principal.mockResolvedValue({ kind: "ACCOUNT", accountId: "target" });
  s.session.mockResolvedValue(retained);
  press("auth.adoptionAdd");
  await vi.waitFor(() =>
    expect(props.onComplete).toHaveBeenCalledWith(retained, getAccountGeneration()),
  );
  expect(s.prepare).not.toHaveBeenCalled();
});
it("cannot resume sign-in against a different active Account", async () => {
  s.principal.mockResolvedValue({ kind: "ACCOUNT", accountId: "other" });
  press("auth.adoptionAdd");
  await vi.waitFor(() =>
    expect(render().some((n) => n.props.accessibilityRole === "alert")).toBe(true),
  );
  expect(s.session).not.toHaveBeenCalled();
  expect(props.onComplete).not.toHaveBeenCalled();
  expect(s.prepare).not.toHaveBeenCalled();
});

it("identifies only the verified target for automation without exposing credentials or doing I/O", () => {
  props.session = {
    ...session,
    identity: {
      ...session.identity,
      userId: "different-target",
    },
  };
  const tree = render();
  expect(tree.filter((n) => n.props.testID).map((n) => n.props.testID)).toEqual([
    "auth-adoption-target-different-target",
  ]);
  expect(JSON.stringify(tree)).not.toContain(session.accessToken);
  expect(s.prepare).not.toHaveBeenCalled();
  expect(s.principal).not.toHaveBeenCalled();
  expect(s.session).not.toHaveBeenCalled();
});
