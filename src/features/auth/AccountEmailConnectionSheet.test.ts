import { beforeEach, expect, it, vi } from "vitest";
import { AccountEmailConnectionSheet } from "./AccountEmailConnectionSheet";

const mock = vi.hoisted(() => ({
  values: [] as unknown[],
  ref: { current: null as unknown },
  cursor: 0,
  mount: undefined as (() => void | (() => void)) | undefined,
  read: vi.fn(),
  request: vi.fn(),
  verify: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (mount: typeof mock.mount) => { mock.mount = mount; },
  useEffectEvent: (fn: unknown) => fn,
  useRef: () => mock.ref,
  useState: (initial: unknown) => {
    const index = mock.cursor++;
    if (index >= mock.values.length) mock.values[index] = initial;
    return [mock.values[index], (value: unknown) => { mock.values[index] = value; }];
  },
}));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator", ScrollView: "ScrollView",
  StyleSheet: { create: (value: unknown) => value },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: "SafeAreaProvider", SafeAreaView: "SafeAreaView",
}));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: "SheetHeader" }));
vi.mock("@/data/auth/accountEmailConnection", () => ({
  createCurrentEmailConnection: async () => ({
    read: mock.read, request: mock.request, verify: mock.verify,
  }),
}));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiSection: "Section", UiText: "Text" }));
vi.mock("@/ui/forms", () => ({ UiTextInput: "Input" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("./EmailVerification", () => ({ EmailVerification: "EmailVerification" }));

type Node = { type: unknown; props: Record<string, any> };
function nodes(value: any): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value?.props) return [];
  return [value, ...nodes(value.props.children)];
}

const currentEmail = "existing@example.test";
const pendingEmail = "new@example.test";
const options = { onClose: vi.fn(), onConnected: vi.fn() };
function render() {
  mock.cursor = 0;
  return nodes(AccountEmailConnectionSheet(options));
}
function step() {
  return render().find((node) => node.type === "EmailVerification")!.props;
}
async function choose(recipientKey: string) {
  render();
  mock.mount?.();
  await vi.waitFor(() => expect(render().find((node) => node.props.label === recipientKey)?.props.disabled).toBe(false));
  render().find((node) => node.props.label === recipientKey)!.props.onPress();
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.values = [];
  mock.ref.current = null;
  mock.read.mockReset().mockResolvedValue({ currentEmail, pendingEmail, hasEmailIdentity: false });
  mock.verify.mockReset();
});

it.each([
  ["Current", currentEmail, "New", pendingEmail],
  ["New", pendingEmail, "Current", currentEmail],
])("presents the remaining mailbox only after confirming the %s mailbox", async (firstRole, first, secondRole, second) => {
  mock.verify.mockResolvedValueOnce({ status: "AWAITING_OTHER", recipient: second });
  mock.verify.mockResolvedValueOnce({ status: "CONNECTED" });
  await choose("account.emailConnection" + firstRole + "Recipient");

  expect(step()).toMatchObject({ email: first, heading: "account.emailConnectionVerify" + firstRole });
  expect(step().progress).toBeUndefined();
  step().onCodeChange("12345678");
  expect(mock.verify).not.toHaveBeenCalled();
  step().onVerify();

  await vi.waitFor(() => expect(step()).toMatchObject({
    email: second, heading: "account.emailConnectionVerify" + secondRole,
    progress: "account.emailConnectionFirstVerified", code: "", busy: false,
  }));
  expect(mock.verify).toHaveBeenCalledExactlyOnceWith(pendingEmail, first, "12345678");
  expect(options.onConnected).not.toHaveBeenCalled();
  step().onCodeChange("87654321");
  step().onVerify();

  await vi.waitFor(() => expect(options.onConnected).toHaveBeenCalledOnce());
  expect(mock.verify).toHaveBeenLastCalledWith(pendingEmail, second, "87654321");
});

it("keeps the original mailbox and shows no progress after verification fails", async () => {
  mock.verify.mockRejectedValueOnce(new Error("synthetic verify failure"));
  await choose("account.emailConnectionCurrentRecipient");
  step().onCodeChange("12345678");
  step().onVerify();

  await vi.waitFor(() => expect(step().error?.title).toBe("auth.verifyUnavailable"));
  expect(step()).toMatchObject({ email: currentEmail, heading: "account.emailConnectionVerifyCurrent" });
  expect(step().progress).toBeUndefined();
  expect(options.onConnected).not.toHaveBeenCalled();
});
