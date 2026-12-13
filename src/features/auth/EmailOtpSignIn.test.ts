import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  SupabaseDevAuthError,
  requestSupabaseDevEmailOtp,
} from "@/data/auth/devSupabaseAuth";
import { EmailOtpSignIn } from "./EmailOtpSignIn";

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  refs: [] as { current: unknown }[],
  cursor: 0,
  refCursor: 0,
  verify: vi.fn(),
  readHistory: vi.fn(),
  focus: undefined as (() => void | (() => void)) | undefined,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: vi.fn(),
  useEffectEvent: (fn: unknown) => fn,
  useMemo: (make: () => unknown) => make(),
  useCallback: (fn: unknown) => fn,
  useRef: (value: unknown) => (state.refs[state.refCursor++] ??= { current: value }),
  useState: (value: unknown) => {
    const index = state.cursor++;
    if (index >= state.values.length) state.values[index] = value;
    return [
      state.values[index],
      (next: unknown) => {
        state.values[index] = next;
      },
    ];
  },
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  Modal: "Modal",
  Pressable: "Pressable",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  ScrollView: "ScrollView",
  Platform: { OS: "ios" },
  StyleSheet: { create: (v: unknown) => v },
  View: "View",
}));
vi.mock("expo-router", () => ({
  useFocusEffect: (run: typeof state.focus) => { state.focus = run; },
}));
vi.mock("@/data/auth/authRepository", async (original) => ({
  ...(await original<typeof import("@/data/auth/authRepository")>()),
  readSignInHistory: state.readHistory,
}));
vi.mock("@/data/auth/accountGeneration", () => ({ getAccountGeneration: () => 1 }));
vi.mock("@/data/auth/devProvisionalSignIn", () => ({
  createDevProvisionalSignIn: () => ({ verify: state.verify, cancel: vi.fn() }),
}));
vi.mock("@/data/auth/devSupabaseAuth", async (original) => ({
  ...(await original<typeof import("@/data/auth/devSupabaseAuth")>()),
  requestSupabaseDevEmailOtp: vi.fn(),
}));
vi.mock("@/ui/controls", () => ({
  UiSection: "Section",
  UiText: "Text",
  UiButton: "Button",
}));
vi.mock("@/ui/forms", () => ({ UiTextInput: "Input" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("./EmailVerification", () => ({ EmailVerification: "EmailVerification" }));
vi.mock("./GoogleSignInButton", () => ({ GoogleSignInButton: "GoogleButton", GoogleSignInPill: "GooglePill" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));
vi.mock("@/components/SheetRoutePanel", () => ({ SheetRoutePanel: "SheetPanel" }));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: "SheetHeader" }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: "SafeAreaProvider", SafeAreaView: "SafeAreaView" }));
vi.mock("./AppleSignInButton", () => ({ AppleSignInButton: "AppleButton" }));

const props = { onAuthenticated: vi.fn(), onBusyChange: vi.fn(), onCancel: vi.fn() };
type Node = { type: unknown; props: Record<string, any> };
function children(value: any): Node[] {
  if (Array.isArray(value)) return value.flatMap(children);
  if (!value?.props) return [];
  return [value, ...children(value.props.children)];
}
function render(options: Parameters<typeof EmailOtpSignIn>[0] = props) {
  state.cursor = state.refCursor = 0;
  return children(EmailOtpSignIn(options));
}
function input(label: string, value: string) {
  render()
    .find((n) => n.props.accessibilityLabel === label)!
    .props.onChangeText(value);
}
function press(label: string) {
  render()
    .find((n) => n.props.label === label)!
    .props.onPress();
}
function verification() {
  return render().find((node) => node.type === "EmailVerification")!.props;
}
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
beforeEach(() => {
  vi.clearAllMocks();
  state.values = [];
  state.refs = [];
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.mocked(requestSupabaseDevEmailOtp).mockReset().mockResolvedValue(undefined);
  state.verify.mockReset();
  state.readHistory.mockReset().mockResolvedValue(null);
});
it("passes a combined invalid/expired failure to the shared page without installing a session", async () => {
  input("account.email", "qa@example.invalid");
  press("auth.sendCode");
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));
  state.verify.mockRejectedValue(
    new SupabaseDevAuthError("private diagnostic", "invalid_code", 403),
  );
  verification().onCodeChange("12345678");
  props.onBusyChange.mockClear();
  verification().onVerify();
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));
  expect(verification().error).toMatchObject({ tone: "code", title: "auth.verifyInvalidOrExpired" });
  expect(props.onAuthenticated).not.toHaveBeenCalled();
  expect(state.verify).toHaveBeenCalledWith({
    provider: "email_otp",
    email: "qa@example.invalid",
    code: "12345678",
  });
});
it.each([
  ["network", "auth.verifyNetwork"],
  ["temporary", "auth.verifyUnavailable"],
] as const)("keeps the existing challenge on a %s verification failure", async (kind, title) => {
  input("account.email", "qa@example.invalid");
  press("auth.sendCode");
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));

  state.verify.mockRejectedValue(new SupabaseDevAuthError("private diagnostic", kind));
  verification().onCodeChange("12345678");
  props.onBusyChange.mockClear();
  verification().onVerify();
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));

  expect(verification().error).toMatchObject({ tone: "warning", title });
  expect(verification().email).toBe("qa@example.invalid");
  expect(requestSupabaseDevEmailOtp).toHaveBeenCalledOnce();
  expect(props.onAuthenticated).not.toHaveBeenCalled();
});

it("shows a rate-limited resend visibly and preserves the existing challenge", async () => {
  input("account.email", "qa@example.invalid");
  press("auth.sendCode");
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));
  vi.mocked(requestSupabaseDevEmailOtp).mockRejectedValue(
    new SupabaseDevAuthError("private diagnostic", "rate_limited", 429),
  );
  props.onBusyChange.mockClear();
  verification().onResend();
  expect(requestSupabaseDevEmailOtp).toHaveBeenCalledTimes(1);
  vi.spyOn(Date, "now").mockReturnValue(verification().retryAt + 1);
  verification().onResend();
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));
  expect(verification().error).toMatchObject({ tone: "warning", title: "auth.rateLimited" });
  expect(verification().email).toBe("qa@example.invalid");
  expect(state.verify).not.toHaveBeenCalled();
});
it("enables verification only for the approved eight-digit OTP", async () => {
  input("account.email", "qa@example.invalid");
  press("auth.sendCode");
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));
  for (const code of ["", "123456", "1234567", "123456789", "abcdefgh"]) {
    verification().onCodeChange(code);
    verification().onVerify();
  }
  verification().onCodeChange("12345678");
  expect(verification().length).toBe(8);
  expect(state.verify).not.toHaveBeenCalled();
  expect(props.onAuthenticated).not.toHaveBeenCalled();
});

it("hosts the email submit with the unified Sheet and creates a full-screen challenge only after sending", async () => {
  const hosted = { ...props, hosted: true };
  const longEmail = "qa-long-test-address-for-narrow-iphone@example.invalid";
  const before = render(hosted);
  expect(before.some(node => node.type === "SheetPanel")).toBe(true);
  expect(before.some(node => node.props.accessibilityLabel === "auth.sendCode")).toBe(false);
  const email = before.find(node => node.props.accessibilityLabel === "account.email")!;
  expect(email.props).toMatchObject({
    multiline: true,
    scrollEnabled: false,
    lineBreakModeIOS: "char",
    hitSlop: { top: 9, bottom: 9 },
    submitBehavior: "submit",
  });
  email.props.onFocus();
  expect(render(hosted).find(node => node.props.accessibilityLabel === "auth.sendCode")?.props.disabled).toBe(true);
  email.props.onChangeText(longEmail);
  const field = render(hosted).find(node => node.props.accessibilityLabel === "account.email")!;
  field.props.onSubmitEditing();
  field.props.onSubmitEditing();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(requestSupabaseDevEmailOtp).toHaveBeenCalledOnce();
  const sheet = render(hosted).find(node => node.type === "SheetPanel")!;
  const fullScreen = children(sheet.props.overlay);
  expect(fullScreen[0].props.presentationStyle).toBe("fullScreen");
  const page = fullScreen.find(node => node.type === "EmailVerification")!;
  expect(page.props.email).toBe(longEmail);
  page.props.onChangeEmail();
  expect(render(hosted).find(node => node.props.accessibilityLabel === "account.email")?.props.value).toBe(longEmail);
});

it("refuses the late sent challenge after the hosted Sheet starts closing", async () => {
  let closing = false;
  let finish!: () => void;
  vi.mocked(requestSupabaseDevEmailOtp).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const hosted = { ...props, hosted: true, isExitPending: () => closing };
  render(hosted).find(node => node.props.accessibilityLabel === "account.email")!.props.onChangeText("qa@example.invalid");
  render(hosted).find(node => node.props.accessibilityLabel === "account.email")!.props.onSubmitEditing();
  closing = true;
  finish();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(render(hosted).find(node => node.type === "SheetPanel")?.props.overlay).toBeUndefined();
});

it("goes back to the original email step without closing its hosted sheet", async () => {
  const hosted = { ...props, hosted: true };
  render(hosted).find(node => node.props.accessibilityLabel === "account.email")!.props.onChangeText("qa@example.invalid");
  render(hosted).find(node => node.props.accessibilityLabel === "account.email")!.props.onSubmitEditing();
  await new Promise<void>(resolve => setImmediate(resolve));
  const otp = () => render(hosted).find(node => node.type === "SheetPanel")?.props.overlay;
  expect(otp().props.visible).toBe(true);
  otp().props.onRequestClose();
  expect(otp()).toBeUndefined();
  expect(props.onCancel).not.toHaveBeenCalled();
  expect(render(hosted).find(node => node.props.accessibilityLabel === "account.email")?.props.value)
    .toBe("qa@example.invalid");
});

it("tells a user with an interrupted local move how to finish from normal sign-in", async () => {
  state.verify.mockResolvedValue({ status: "VERIFIED", session: { accessToken: "fixture" } });
  props.onAuthenticated.mockRejectedValueOnce(Error("GUEST_ADOPTION_LOCAL_RECOVERY_REQUIRED"));
  render().find(node => node.type === "AppleButton")!.props.onPress();
  await vi.waitFor(() => expect(props.onBusyChange).toHaveBeenLastCalledWith(false));
  expect(render().find(node => node.props.accessibilityRole === "alert")?.props.children)
    .toBe("auth.adoptionResume");
  expect(requestSupabaseDevEmailOtp).not.toHaveBeenCalled();
});


it.each(["google", "apple", "email"] as const)("puts the %s hint on its control only", async (method) => {
  const hosted = { ...props, hosted: true };
  const initial = render(hosted);
  expect(initial.every((node) => !node.props.testID?.startsWith("login-last-used-"))).toBe(true);
  state.readHistory.mockResolvedValue({
    method,
    ...(method === "email" ? { email: "qa@example.test" } : {}),
  });
  state.focus?.();
  const badges = (tree: Node[]) => [
    ...tree,
    ...children(tree.find((node) => node.type === "AppleButton")?.props.overlay),
  ].filter((node) => node.props.testID?.startsWith("login-last-used-"));
  await vi.waitFor(() => {
    expect(badges(render(hosted)).map((node) => node.props.testID)).toEqual([`login-last-used-${method}`]);
  });
  expect(badges(render(hosted))[0].props.pointerEvents).toBe("none");
  const email = () => render(hosted).find((node) => node.props.accessibilityLabel === "account.email")!.props;
  expect(email().value).toBe(method === "email" ? "qa@example.test" : "");
  expect(email().autoFocus).toBeUndefined();
  expect(requestSupabaseDevEmailOtp).not.toHaveBeenCalled();
  if (method === "email") {
    const tree = render(hosted);
    const emailSlot = tree.find((node) => {
      const nested = children(node.props.children);
      return nested.some((child) => child.props.accessibilityLabel === "account.email") &&
        nested.some((child) => child.props.testID === "login-last-used-email") &&
        !nested.some((child) => child.props.accessibilityLabel === "auth.sendCode");
    });
    expect(emailSlot).toBeDefined();
    expect(tree.some((node) => node.props.accessibilityLabel === "auth.sendCode")).toBe(true);
    render(hosted).find((node) => node.props.accessibilityLabel === "auth.clearEmail")!.props.onPress();
    expect(email().value).toBe("");
    email().onChangeText("changed@example.test");
    state.focus?.();
    await vi.waitFor(() => expect(state.readHistory).toHaveBeenCalledTimes(2));
    expect(email().value).toBe("changed@example.test");
    expect(requestSupabaseDevEmailOtp).not.toHaveBeenCalled();
  }
});

it("forwards the add-account context and preserves typing during the history lookup", async () => {
  let resolve!: (value: { method: "email" }) => void;
  state.readHistory.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const hosted = { ...props, hosted: true, historyContext: "add-account" as const };
  render(hosted);
  state.focus?.();
  render(hosted).find((node) => node.props.accessibilityLabel === "account.email")!.props.onChangeText("new@example.test");
  await vi.waitFor(() => expect(state.readHistory).toHaveBeenCalledWith("add-account"));
  resolve({ method: "email" });
  await vi.waitFor(() => expect(render(hosted).some((node) => node.props.testID === "login-last-used-email")).toBe(true));
  expect(render(hosted).find((node) => node.props.accessibilityLabel === "account.email")!.props.value).toBe("new@example.test");
});

it.each(["IMPORT", "CREATE"] as const)("shows the remembered method in the %s sheet at equal provider height", async (returningTripAction) => {
  state.readHistory.mockResolvedValue({ method: "google" });
  const hosted = { ...props, hosted: true, returningTripAction };
  render(hosted);
  state.focus?.();
  await vi.waitFor(() => expect(render(hosted).some(node => node.props.testID === "login-last-used-google")).toBe(true));
  const tree = render(hosted);
  const google = tree.find(node => node.type === "GooglePill")!;
  const apple = tree.find(node => node.type === "AppleButton")!;
  expect(google.props.minHeight).toBe(apple.props.height);
  expect(apple.props.height).toBe(52);
  expect(tree.find(node => node.props.accessibilityLabel === "account.email")?.props.value).toBe("");
});

it("offers reviewer password sign-in only on the hosted Shared DEV TestFlight form", () => {
  const reviewButton = (options = props) =>
    render(options).find((node) => node.props.label === "auth.reviewerPassword");
  const hostedProps = { ...props, hosted: true };
  expect(reviewButton(hostedProps)).toBeUndefined();
  vi.stubEnv("EXPO_PUBLIC_OTR_TESTFLIGHT_SHARED_DEV", "1");
  expect(reviewButton()).toBeUndefined();
  expect(reviewButton(hostedProps)).toBeDefined();
});

it("installs a verified reviewer password session without requesting an OTP", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_TESTFLIGHT_SHARED_DEV", "1");
  const hostedProps = { ...props, hosted: true };
  const field = (key: string) => render(hostedProps).find((node) => node.props.accessibilityLabel === key)!;
  const button = (key: string) => render(hostedProps).find((node) => node.props.label === key)!;
  const session = { accessToken: "access", refreshToken: "refresh", expiresAt: null, identity: { userId: "reviewer", email: "qa@example.invalid", displayName: "Reviewer" } };
  state.verify.mockResolvedValueOnce({ status: "VERIFIED", provider: "email_password", session });
  button("auth.reviewerPassword").props.onPress();
  field("account.email").props.onChangeText("qa@example.invalid");
  expect(field("account.password").props.secureTextEntry).toBe(true);
  field("account.password").props.onChangeText("a fake password ");
  button("account.login").props.onPress();
  await vi.waitFor(() => expect(props.onAuthenticated).toHaveBeenCalledWith(session, 1));
  expect(state.verify).toHaveBeenCalledWith({ provider: "email_password", email: "qa@example.invalid", password: "a fake password " });
  expect(requestSupabaseDevEmailOtp).not.toHaveBeenCalled();
  expect(field("account.password").props.value).toBe("");
});
