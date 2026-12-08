import { afterEach, expect, it, vi } from "vitest";
import { EmailVerification } from "./EmailVerification";

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: vi.fn(),
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [typeof value === "function" ? value() : value, vi.fn()],
}));
vi.mock("react-native", () => ({
  KeyboardAvoidingView: "KeyboardAvoidingView", Platform: { OS: "ios" },
  ScrollView: "ScrollView", View: "View", StyleSheet: { create: (v: unknown) => v },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: "SafeAreaProvider", SafeAreaView: "SafeAreaView",
}));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: "SheetHeader" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "Text" }));
vi.mock("@/ui/forms", () => ({ UiTextInput: "Input" }));
vi.mock("@/ui/locale", () => ({ t: (key: string, params?: { time?: string }) => params?.time ?? key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));

type Element = { type: unknown; props: Record<string, any> };
function nodes(value: any): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value?.props) return [];
  return [value, ...nodes(value.props.children)];
}
function render(overrides: Partial<Parameters<typeof EmailVerification>[0]> = {}) {
  const props = {
    email: "tester@example.test", length: 8, code: "",
    onCodeChange: vi.fn(), onVerify: vi.fn(), onResend: vi.fn(), onChangeEmail: vi.fn(),
    busy: false, verifying: false, ...overrides,
  };
  const scene = nodes(EmailVerification(props));
  const digitControl = scene.find((node) => typeof node.type === "function" && node.props.length !== undefined)!;
  const renderDigits = digitControl.type as (input: unknown) => unknown;
  const digits = nodes(renderDigits(digitControl.props));
  return { scene, digits, props, primary: scene.find((node) => node.props.label === "auth.verify") };
}
afterEach(() => vi.restoreAllMocks());

it("renders one AutoFill input, accepts a formatted paste, and waits for explicit verification", () => {
  const { digits, props, primary } = render({ code: "12" });
  const inputs = digits.filter((node) => node.type === "Input");
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props).toMatchObject({ textContentType: "oneTimeCode", keyboardType: "number-pad" });
  expect(primary?.props.disabled).toBe(true);
  inputs[0].props.onChangeText("1234 5678");
  expect(props.onCodeChange).toHaveBeenCalledExactlyOnceWith("12345678");
  expect(props.onVerify).not.toHaveBeenCalled();
  inputs[0].props.onChangeText("1");
  expect(props.onCodeChange).toHaveBeenLastCalledWith("1");
  const completed = render({ code: "12345678" });
  expect(completed.primary?.props.disabled).toBe(false);
  completed.primary?.props.onPress();
  expect(completed.props.onVerify).toHaveBeenCalledOnce();
});

it("uses the challenge length, renders the server countdown, and keeps errors next to the primary action", () => {
  vi.spyOn(Date, "now").mockReturnValue(1_000);
  const view = render({ length: 6, code: "123456", retryAt: 25_000,
    error: { title: "Incorrect code", tone: "code" },
  });
  expect(view.digits.filter((node) => node.type === "Text")).toHaveLength(6);
  expect(view.scene.find((node) => node.props.label === "00:24")?.props.disabled).toBe(true);
  const alert = view.scene.findIndex((node) => node.props.accessibilityRole === "alert");
  expect(alert).toBeGreaterThan(0);
  expect(alert).toBeLessThan(view.scene.indexOf(view.primary!));
  expect(view.scene.find((node) => node.type === "SheetHeader")?.props.leadingIcon).toBe("back");
});

it("shows a caller's confirmation progress without changing explicit verification", () => {
  const defaultView = render();
  expect(defaultView.scene.some((node) => node.props.children === "auth.verifyCheckEmail")).toBe(true);
  const second = render({ heading: "Verify your new email", progress: "First email verified", code: "12345678" });
  expect(second.scene.some((node) => node.props.children === "Verify your new email")).toBe(true);
  expect(second.scene.find((node) => node.props.children === "First email verified")?.props.accessibilityLiveRegion).toBe("polite");
  expect(second.props.onVerify).not.toHaveBeenCalled();
  second.primary?.props.onPress();
  expect(second.props.onVerify).toHaveBeenCalledOnce();
});
