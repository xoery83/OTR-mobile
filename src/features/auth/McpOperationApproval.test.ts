import { afterEach, expect, it, vi } from "vitest";
import { operationApprovalViewSchema } from "@/data/api/mcpOperationApprovalContracts";
import { setUiLocale, t } from "@/ui/locale";
import { McpOperationApproval } from "./McpOperationApproval";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: vi.fn(),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values))
      state.values[index] = typeof initial === "function" ? initial() : initial;
    return [
      state.values[index],
      (next: unknown) => {
        state.values[index] = next;
      },
    ];
  },
}));
vi.mock("react-native", () => ({
  ScrollView: "ScrollView",
  View: "View",
  Text: "Text",
  StyleSheet: { create: (v: unknown) => v },
}));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiSection: "Section" }));
vi.mock("@/ui/textInput", () => ({ UiTextInput: "Input" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));

const id = "e19d82d6-01fc-4d65-8080-a66f284f6294";
const currency = {
  id,
  state: "PENDING",
  accountId: id,
  clientId: id,
  clientName: "ChatGPT",
  resource: "https://synthetic.invalid/mcp",
  tripId: id,
  operationId: id,
  digest: "a".repeat(64),
  kind: "TRIP_CURRENCY",
  targetName: "Winter trip",
  currencyChange: {
    currentCurrency: "NZD",
    proposedCurrency: "AUD",
    settingsRevision: 7,
    affectedExpenses: 4,
    expectedUnresolvedCount: 1,
  },
  call: {
    request: {
      proposedCurrency: "AUD",
      baseSettingsRevision: 7,
      previewDigest: "b".repeat(64),
    },
  },
  completed: false,
  expiresAt: null,
  decisionAt: null,
  csrfContext: "synthetic-context",
} as const;

type Node = {
  props: {
    children?: unknown;
    label?: string;
    accessibilityRole?: string;
    disabled?: boolean;
    onPress?: () => void;
  };
};
function nodes(raw: unknown): Node[] {
  if (Array.isArray(raw)) return raw.flatMap(nodes);
  if (!raw || typeof raw !== "object" || !("props" in raw)) return [];
  const node = raw as Node;
  return [node, ...nodes(node.props.children)];
}
function render(currencyView: unknown = currency) {
  const repository = {
    requestCode: vi.fn(),
    verifyCode: vi.fn(),
    load: vi.fn(),
    decide: vi.fn(),
    close: vi.fn(),
  };
  state.values[6] = operationApprovalViewSchema.parse(currencyView);
  const rerender = () => {
    state.cursor = 0;
    return nodes(McpOperationApproval({ repository }));
  };
  return { repository, rerender };
}
afterEach(() => {
  state.values = [];
  setUiLocale("en");
});

it("shows the bound currency preview, expected valuation impact and exact approval", () => {
  const { rerender } = render();
  const rendered = rerender();
  const copy = rendered.map(({ props }) => props.children);
  expect(copy).toContain("Trip: Winter trip");
  expect(copy).toContain("Change Journey settlement currency from NZD to AUD");
  expect(copy).toContain("Ledger settings revision 7");
  expect(copy).toContain("Affected Expenses (4)");
  expect(copy).toContain("Expenses expected to still need valuation (1)");
  expect(
    rendered.find(({ props }) => props.label === t("operationApproval.approveCurrency"))
      ?.props.disabled,
  ).toBe(false);
  expect(
    rendered.some(({ props }) => props.label === t("operationApproval.approveDelete")),
  ).toBe(false);
  setUiLocale("zh-Hans");
  expect(rerender().map(({ props }) => props.children)).toContain(
    "将行程结算币种从 NZD 改为 AUD",
  );
});

it("requires fresh status after an unavailable currency check before enabling decision", async () => {
  const { repository, rerender } = render();
  const check = () =>
    rerender()
      .find(({ props }) => props.label === t("operationApproval.check"))
      ?.props.onPress?.();
  const approve = () =>
    rerender().find(({ props }) => props.label === t("operationApproval.approveCurrency"))
      ?.props;
  repository.load.mockRejectedValueOnce(new Error("invalid approval"));
  check();
  await vi.waitFor(() =>
    expect(
      rerender().find(({ props }) => props.accessibilityRole === "alert")?.props.children,
    ).toBe(t("operationApproval.unavailable")),
  );
  expect(approve()?.disabled).toBe(true);
  repository.load.mockResolvedValueOnce(operationApprovalViewSchema.parse(currency));
  check();
  await vi.waitFor(() => expect(approve()?.disabled).toBe(false));
  expect(repository.decide).not.toHaveBeenCalled();
});

it.each([
  { kind: undefined },
  { kind: "TRIP_DELETE" },
  { kind: "TRIP_RENAME" },
  { targetName: undefined },
  { currencyChange: undefined },
  { currencyChange: { ...currency.currencyChange, currentCurrency: undefined } },
  { currencyChange: { ...currency.currencyChange, affectedExpenses: undefined } },
  { currencyChange: { ...currency.currencyChange, expectedUnresolvedCount: undefined } },
  { currencyChange: { ...currency.currencyChange, proposedCurrency: "USD" } },
  { currencyChange: { ...currency.currencyChange, settingsRevision: 8 } },
  { call: { request: { ...currency.call.request, previewDigest: undefined } } },
])("rejects an incomplete or inconsistent currency approval (%j)", (patch) => {
  expect(operationApprovalViewSchema.safeParse({ ...currency, ...patch }).success).toBe(
    false,
  );
});

it("retains the delete presentation for the original lifecycle request", () => {
  const { rerender } = render({
    ...currency,
    kind: "TRIP_DELETE",
    currencyChange: undefined,
    call: {
      request: {
        operationId: id,
        tripId: id,
        expectedMetadataRevision: 7,
        graphHash: "c".repeat(64),
        reason: "Synthetic user request",
        action: "DELETE",
      },
    },
  });
  expect(
    rerender().some(({ props }) => props.label === t("operationApproval.approveDelete")),
  ).toBe(true);
});
