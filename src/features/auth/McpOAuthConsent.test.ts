import { beforeEach, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { McpConsentError } from "@/data/auth/mcpOAuthConsentRepository";
import { McpOAuthConsent } from "./McpOAuthConsent";
import { ProviderSignInPill } from "./ProviderSignInPill";
import { visual } from "@/ui/visual";
const state = vi.hoisted(() => ({
  values: [] as unknown[],
  refs: [] as { current: unknown }[],
  cursor: 0,
  refCursor: 0,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: vi.fn(),
  useRef: (value: unknown) => (state.refs[state.refCursor++] ??= { current: value }),
  useState: (value: unknown) => {
    const index = state.cursor++;
    if (index >= state.values.length)
      state.values[index] = typeof value === "function" ? value() : value;
    return [
      state.values[index],
      (next: unknown) => {
        state.values[index] = next;
      },
    ];
  },
}));
vi.mock("react-native", () => ({
  ScrollView: "Scroll",
  Pressable: "Pressable",
  View: "View",
  Text: "Text",
  StyleSheet: { create: (v: unknown) => v },
}));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiSection: "Section" }));
vi.mock("@/ui/textInput", () => ({ UiTextInput: "Input" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
type Node = {
  type: unknown;
  props: {
    children?: unknown;
    label?: string;
    provider?: "google" | "apple";
    height?: number;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    onPress?: () => void;
    onChangeText?: (v: string) => void;
    disabled?: boolean;
  };
};
function nodes(raw: unknown): Node[] {
  if (Array.isArray(raw)) return raw.flatMap(nodes);
  if (!raw || typeof raw !== "object" || !("props" in raw)) return [];
  const node = raw as Node;
  return [node, ...nodes(node.props.children)];
}
function fixture(showUnavailableProviders = false, reviewer = false) {
  const repo = {
    browserProviders: [] as ("google" | "apple")[],
    identityLinkEnabled: false,
    platform: undefined as "ChatGPT" | "Claude" | undefined,
    supportsDecisionRecovery: true,
    switchAccount: vi.fn(async () => undefined),
    linkProvider: vi.fn(),
    signInProvider: vi.fn(),
    requestCode: vi.fn(async () => undefined),
    verifyCode: vi.fn(),
    signInWithPassword: reviewer ? vi.fn() : undefined,
    load: vi.fn(),
    decide: vi.fn(),
    close: vi.fn(async (): Promise<void> => undefined),
  };
  const navigate = vi.fn();
  function render() {
    state.cursor = state.refCursor = 0;
    return nodes(McpOAuthConsent({ repository: repo, navigate, showUnavailableProviders }));
  }
  const fill = (label: string, text: string) =>
    render().find((n) => n.props.accessibilityLabel === label)!.props.onChangeText!(text);
  const press = (label: string) =>
    render().find((n) => (n.props.label ?? n.props.accessibilityLabel) === label)!.props.onPress!();
  return { repo, navigate, render, fill, press };
}
beforeEach(() => {
  state.values = [];
  state.refs = [];
  vi.clearAllMocks();
});
it("shows invalid/expired OTP as a localized alert and never proceeds", async () => {
  const q = fixture();
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() =>
    expect(
      q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code"),
    ).toBe(true),
  );
  q.repo.verifyCode.mockRejectedValueOnce(new McpConsentError("OTP_FAILED"));
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() =>
    expect(
      q.render().find((n) => n.props.accessibilityRole === "alert")?.props.children,
    ).toBe("oauthConsent.OTP_FAILED"),
  );
  expect(q.repo.decide).not.toHaveBeenCalled();
  expect(q.navigate).not.toHaveBeenCalled();
});
it.each([
  ["ChatGPT", "https://chatgpt.com/", false],
  ["Claude", "https://claude.ai/", false],
  [undefined, undefined, false],
  ["ChatGPT", "https://chatgpt.com/", true],
] as const)("keeps an expired managed request closed (%s, %s, cleanup failure %s)", async (platform, target, closeFails) => {
  const q = fixture();
  q.repo.platform = platform;
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() =>
    expect(q.render().some((node) => node.props.accessibilityLabel === "oauthConsent.code")).toBe(true),
  );
  q.repo.verifyCode.mockRejectedValueOnce(new McpConsentError("CLOSED"));
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() =>
    expect(q.render().find((node) => node.props.accessibilityRole === "alert")?.props.children)
      .toBe("oauthConsent.CLOSED"),
  );
  const rendered = q.render();
  expect(rendered.some((node) => node.props.accessibilityLabel === "oauthConsent.email")).toBe(false);
  expect(rendered.some((node) => node.props.label === "oauthConsent.allow")).toBe(false);
  expect(rendered.some((node) => node.props.label === "oauthConsent.returnPlatform")).toBe(!!target);
  expect(q.repo.decide).not.toHaveBeenCalled();
  if (closeFails) {
    q.repo.close.mockRejectedValueOnce(new McpConsentError("UNAVAILABLE"));
    q.press("oauthConsent.returnPlatform");
    await vi.waitFor(() =>
      expect(q.render().find((node) => node.props.accessibilityRole === "alert")?.props.children)
        .toBe("oauthConsent.CALLBACK_FAILED"),
    );
    expect(q.render().some((node) => node.props.accessibilityLabel === "oauthConsent.email")).toBe(false);
    expect(q.render().some((node) => node.props.label === "oauthConsent.returnPlatform")).toBe(false);
    expect(q.navigate).not.toHaveBeenCalled();
  } else if (target) {
    let finishClose!: () => void;
    q.repo.close.mockImplementationOnce(() => new Promise<void>((resolve) => { finishClose = resolve; }));
    q.press("oauthConsent.returnPlatform");
    expect(q.navigate).not.toHaveBeenCalled();
    finishClose();
    await vi.waitFor(() => expect(q.navigate).toHaveBeenCalledWith(target));
  } else {
    expect(q.navigate).not.toHaveBeenCalled();
  }
});

it("requires an explicit decision then normal session cleanup before redirect", async () => {
  const q = fixture(),
    events: string[] = [];
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() =>
    expect(
      q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code"),
    ).toBe(true),
  );
  q.repo.verifyCode.mockResolvedValueOnce({
    kind: "CONSENT",
    accountId: "unit",
    clientName: "Unit Client",
  });
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() =>
    expect(q.render().some((n) => n.props.label === "oauthConsent.allow")).toBe(true),
  );
  expect(q.repo.decide).not.toHaveBeenCalled();
  q.repo.decide.mockResolvedValueOnce({
    kind: "REDIRECT",
    url: "https://chatgpt.com/connector/oauth/unit?code=unit",
  });
  q.repo.close.mockImplementationOnce(async () => {
    events.push("cleanup");
  });
  q.navigate.mockImplementationOnce(() => {
    events.push("navigate");
  });
  q.press("oauthConsent.allow");
  await vi.waitFor(() => expect(q.navigate).toHaveBeenCalledOnce());
  expect(q.repo.decide).toHaveBeenCalledWith(true);
  expect(events).toEqual(["cleanup", "navigate"]);
});
it.each([
  ["READ_WRITE", "oauthConsent.writeScope"],
  ["BETA_READ_WRITE", "oauthConsent.betaScope"],
])(
  "shows %s scope and waits for its connection decision",
  async (businessAccess, scopeKey) => {
    const q = fixture();
    q.fill("oauthConsent.email", "qa@example.invalid");
    q.press("oauthConsent.send");
    await vi.waitFor(() =>
      expect(
        q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code"),
      ).toBe(true),
    );
    q.repo.verifyCode.mockResolvedValueOnce({
      kind: "CONSENT",
      accountId: "unit",
      clientName: "Unit Client",
      businessAccess,
    });
    q.fill("oauthConsent.code", "12345678");
    q.press("oauthConsent.verify");
    await vi.waitFor(() =>
      expect(q.render().some((n) => n.props.label === "oauthConsent.allow")).toBe(true),
    );
    expect(q.render().some((n) => n.props.children === scopeKey)).toBe(true);
    expect(q.repo.decide).not.toHaveBeenCalled();
    q.repo.decide.mockResolvedValueOnce({
      kind: "REDIRECT",
      url: "https://claude.ai/api/mcp/auth_callback?code=unit",
    });
    q.press("oauthConsent.allow");
    await vi.waitFor(() => expect(q.repo.decide).toHaveBeenCalledWith(true));
  },
);
it("keeps rate-limit errors visible and invalid email submit disabled", async () => {
  const q = fixture();
  q.fill("oauthConsent.email", "invalid");
  expect(
    q.render().find((n) => n.props.accessibilityLabel === "oauthConsent.send")?.props.disabled,
  ).toBe(true);
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.repo.requestCode.mockRejectedValueOnce(new McpConsentError("RATE_LIMIT"));
  q.press("oauthConsent.send");
  await vi.waitFor(() =>
    expect(
      q.render().find((n) => n.props.accessibilityRole === "alert")?.props.children,
    ).toBe("oauthConsent.RATE_LIMIT"),
  );
  expect(q.navigate).not.toHaveBeenCalled();
});

it("finishes policy-satisfied OTP reuse with cleanup and navigation, without asking for another approval", async () => {
  const q = fixture(),
    events: string[] = [];
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() =>
    expect(
      q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code"),
    ).toBe(true),
  );
  q.repo.verifyCode.mockResolvedValueOnce({
    kind: "REDIRECT",
    url: "https://chatgpt.com/connector/oauth/unit?code=unit",
  });
  q.repo.close.mockImplementationOnce(async () => {
    events.push("cleanup");
  });
  q.navigate.mockImplementationOnce(() => {
    events.push("navigate");
  });
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() => expect(q.navigate).toHaveBeenCalledOnce());
  expect(events).toEqual(["cleanup", "navigate"]);
  expect(q.repo.decide).not.toHaveBeenCalled();
});

it("shows only explicitly configured provider controls and opens before async login", async () => {
  const q = fixture();
  expect(q.render().some((n) => n.type === ProviderSignInPill)).toBe(false);
  q.repo.browserProviders = ["google", "apple"];
  q.repo.identityLinkEnabled = true;
  const popup = { receive: vi.fn(), close: vi.fn() };
  const open = vi.fn(() => popup);
  q.repo.signInProvider.mockResolvedValueOnce({
    kind: "CONSENT",
    accountId: "unit",
    clientName: "Unit",
  });
  state.cursor = state.refCursor = 0;
  const tree = nodes(
    McpOAuthConsent({ repository: q.repo, navigate: q.navigate, openProvider: open }),
  );
  const buttons = tree.filter((node) => node.type === ProviderSignInPill);
  expect(buttons.map((node) => node.props.provider)).toEqual(["google", "apple"]);
  expect(buttons.map((node) => node.props.height)).toEqual([
    visual.authSignIn.rowHeight,
    visual.authSignIn.rowHeight,
  ]);
  buttons[0].props.onPress!();
  expect(open).toHaveBeenCalledOnce();
  await vi.waitFor(() =>
    expect(q.repo.signInProvider).toHaveBeenCalledWith("google", popup),
  );
  const labels = q.render().map((node) => node.props.label);
  expect(labels).toContain("oauthConsent.allow");
  expect(labels).not.toContain("oauthConsent.linkGoogle");
  expect(labels).not.toContain("oauthConsent.linkApple");
  expect(q.repo.decide).not.toHaveBeenCalled();
  expect(q.navigate).not.toHaveBeenCalled();
});


it("shows unavailable social options on managed QA relink without starting provider login", () => {
  const q = fixture(true);
  for (const provider of ["apple", "google"]) {
    const button = q.render().find(
      (node) => node.type === ProviderSignInPill && node.props.provider === provider,
    );
    expect(button?.props.disabled).toBe(true);
    button?.props.onPress?.();
  }
  expect(q.render().some((node) => node.props.children === "oauthConsent.qaEmailOnly")).toBe(true);
  expect(q.repo.signInProvider).not.toHaveBeenCalled();
});


it("checks the same uncertain consent read-only instead of offering another decision", async () => {
  const q = fixture();
  q.repo.platform = "ChatGPT";
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code")).toBe(true));
  q.repo.verifyCode.mockResolvedValueOnce({ kind: "CONSENT", accountId: "unit", clientName: "Unit Client" });
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.label === "oauthConsent.allow")).toBe(true));
  q.repo.decide.mockRejectedValueOnce(new McpConsentError("DECISION_UNKNOWN"));
  q.press("oauthConsent.allow");
  await vi.waitFor(() => expect(q.render().find((n) => n.props.accessibilityRole === "alert")?.props.children).toBe("oauthConsent.DECISION_UNKNOWN"));
  for (const label of ["oauthConsent.allow", "oauthConsent.decline"]) {
    expect(q.render().find((n) => n.props.label === label)).toBeUndefined();
  }
  expect(q.render().find((n) => n.props.label === "oauthConsent.returnPlatform")).toBeDefined();
  q.repo.load.mockRejectedValueOnce(new McpConsentError("DECISION_UNKNOWN"));
  q.press("oauthConsent.checkDecision");
  await vi.waitFor(() => expect(q.repo.load).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(q.render().find((n) => n.props.label === "oauthConsent.checkDecision")?.props.disabled).toBe(false));
  expect(q.render().find((n) => n.props.label === "oauthConsent.allow")).toBeUndefined();
  q.repo.load.mockResolvedValueOnce({ kind: "DECIDED", decision: "APPROVED" });
  q.press("oauthConsent.checkDecision");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.children === "oauthConsent.platformApproved")).toBe(true));
  expect(q.repo.decide).toHaveBeenCalledTimes(1);
  expect(q.repo.verifyCode).toHaveBeenCalledTimes(1);
  expect(q.repo.signInProvider).not.toHaveBeenCalled();
  expect(q.navigate).not.toHaveBeenCalled();
});

it("closes the temporary session before leaving an unresolved consent", async () => {
  const q = fixture();
  q.repo.platform = "ChatGPT";
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code")).toBe(true));
  q.repo.verifyCode.mockResolvedValueOnce({ kind: "CONSENT", accountId: "unit" });
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.label === "oauthConsent.allow")).toBe(true));
  q.repo.decide.mockRejectedValueOnce(new McpConsentError("DECISION_UNKNOWN"));
  q.press("oauthConsent.allow");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.label === "oauthConsent.checkDecision")).toBe(true));
  let finishClose!: () => void;
  q.repo.close.mockImplementationOnce(() => new Promise<void>((resolve) => { finishClose = resolve; }));
  q.press("oauthConsent.returnPlatform");
  expect(q.navigate).not.toHaveBeenCalled();
  finishClose();
  await vi.waitFor(() => expect(q.navigate).toHaveBeenCalledWith("https://chatgpt.com/"));
  expect(q.repo.decide).toHaveBeenCalledTimes(1);
  expect(q.repo.load).not.toHaveBeenCalled();
});

it("can switch accounts before consent without making any decision", async () => {
  const q = fixture();
  q.fill("oauthConsent.email", "first@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code")).toBe(true));
  q.repo.verifyCode.mockResolvedValueOnce({ kind: "CONSENT", accountId: "unit", accountLabel: "first@example.invalid" });
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.label === "oauthConsent.switchAccount")).toBe(true));
  q.press("oauthConsent.switchAccount");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.email")).toBe(true));
  expect(q.render().find((n) => n.props.accessibilityLabel === "oauthConsent.send")?.props.disabled).toBe(true);
  expect(q.repo.switchAccount).toHaveBeenCalledOnce();
  expect(q.repo.decide).not.toHaveBeenCalled();
  expect(q.navigate).not.toHaveBeenCalled();
});

it("preserves the exact validated callback when navigation fails and never repeats consent", async () => {
  const q = fixture();
  q.fill("oauthConsent.email", "qa@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.accessibilityLabel === "oauthConsent.code")).toBe(true));
  q.repo.verifyCode.mockResolvedValueOnce({ kind: "CONSENT", accountId: "unit", platform: "ChatGPT" });
  q.fill("oauthConsent.code", "12345678");
  q.press("oauthConsent.verify");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.label === "oauthConsent.allow")).toBe(true));
  const url = "https://chatgpt.com/connector/oauth/unit?code=unit";
  q.repo.decide.mockResolvedValueOnce({ kind: "REDIRECT", url });
  q.navigate.mockImplementationOnce(() => { throw Error("unavailable"); });
  q.press("oauthConsent.allow");
  await vi.waitFor(() => expect(q.render().some((n) => n.props.children === "oauthConsent.CALLBACK_FAILED")).toBe(true));
  expect(q.render().some((n) => n.props.children === "oauthConsent.approvedTitle")).toBe(false);
  q.press("oauthConsent.returnPlatform");
  await vi.waitFor(() => expect(q.navigate).toHaveBeenCalledTimes(2));
  expect(q.navigate).toHaveBeenLastCalledWith(url);
  expect(q.repo.decide).toHaveBeenCalledOnce();
  expect(q.repo.close).toHaveBeenCalledOnce();
});

it("keeps the email cooldown visible and usable after correcting the address", async () => {
  const q = fixture();
  q.fill("oauthConsent.email", "first@example.invalid");
  q.press("oauthConsent.send");
  await vi.waitFor(() => expect(q.render().some((node) => node.props.accessibilityLabel === "oauthConsent.code")).toBe(true));
  vi.useFakeTimers();
  const stopTimer = vi.mocked(useEffect).mock.calls.at(-1)?.[0]();
  try {
    q.fill("oauthConsent.email", "second@example.invalid");
    expect(q.render().some((node) => node.props.children === "oauthConsent.wait")).toBe(true);
    expect(q.render().find((node) => node.props.accessibilityLabel === "oauthConsent.send")?.props.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(q.render().find((node) => node.props.accessibilityLabel === "oauthConsent.send")?.props.disabled).toBe(false);
    q.press("oauthConsent.send");
    expect(q.repo.requestCode).toHaveBeenCalledWith("second@example.invalid");
  } finally {
    stopTimer?.();
    vi.useRealTimers();
  }
});

it("offers password sign-in only when the issuer supplies it and retains the email-code path", async () => {
  const normal = fixture();
  expect(normal.render().some((node) => node.props.label === "auth.reviewerPassword")).toBe(false);
  const reviewer = fixture(false, true);
  reviewer.fill("oauthConsent.email", "reviewer@example.invalid");
  reviewer.press("auth.reviewerPassword");
  expect(reviewer.render().some((node) => node.props.accessibilityLabel === "oauthConsent.send")).toBe(false);
  reviewer.repo.signInWithPassword!.mockResolvedValueOnce({ kind: "REDIRECT", url: "https://issuer.example.invalid/auth" });
  reviewer.fill("account.password", "synthetic-test-password");
  reviewer.press("account.login");
  await vi.waitFor(() => expect(reviewer.navigate).toHaveBeenCalledWith("https://issuer.example.invalid/auth"));
  expect(reviewer.repo.signInWithPassword).toHaveBeenCalledWith("reviewer@example.invalid", "synthetic-test-password");
  expect(reviewer.repo.requestCode).not.toHaveBeenCalled();
  expect(reviewer.repo.decide).not.toHaveBeenCalled();
});

it("allows a reviewer to return to email code after a failed password exchange", async () => {
  const reviewer = fixture(false, true);
  reviewer.fill("oauthConsent.email", "reviewer@example.invalid");
  reviewer.press("auth.reviewerPassword");
  reviewer.fill("account.password", "synthetic-test-password");
  reviewer.repo.signInWithPassword!.mockRejectedValueOnce(new McpConsentError("PASSWORD_FAILED"));
  reviewer.press("account.login");
  await vi.waitFor(() =>
    expect(reviewer.render().find((node) => node.props.accessibilityRole === "alert")?.props.children)
      .toBe("oauthConsent.PASSWORD_FAILED"),
  );
  expect(reviewer.render().find((node) => node.props.label === "account.login")?.props.disabled).toBe(true);
  reviewer.press("auth.useEmailCode");
  reviewer.press("oauthConsent.send");
  await vi.waitFor(() => expect(reviewer.repo.requestCode).toHaveBeenCalledWith("reviewer@example.invalid"));
  expect(reviewer.navigate).not.toHaveBeenCalled();
});
