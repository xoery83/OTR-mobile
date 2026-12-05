import { UiTextInput, UiDatePicker, UiChoiceChip, UiFormRow } from "./forms";
import { formatLedgerMoney } from "@/features/ledger/format";
import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import { UiFoundationFixture } from "./UiFoundationFixture";
import { UiButton, UiText } from "./controls";
import { getUiLocale, getFormatLocale, setUiLocale, t } from "./locale";
import { uiPalette } from "./palette";
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
const state = vi.hoisted(() => ({
  scheme: "light" as "light" | "dark",
  fontScale: 1,
  input: {} as Record<string, any>,
  picker: {} as Record<string, any>,
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactNode) => string;
};
vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  const flatten = (value: unknown): Record<string, unknown> =>
    Array.isArray(value)
      ? Object.assign({}, ...value.filter(Boolean).map(flatten))
      : ((value as Record<string, unknown>) ?? {});
  const primitive = (tag: string) => (props: Record<string, any>) =>
    createElement(
      tag,
      {
        style: flatten(props.style),
        disabled: props.disabled,
        "aria-label": props.accessibilityLabel,
        "aria-disabled": props.accessibilityState?.disabled,
      },
      props.children,
    );
  return {
    TextInput: (props: Record<string, any>) => {
      state.input = props;
      return createElement("input", {
        style: flatten(props.style),
        disabled: props.editable === false,
        placeholder: props.placeholder,
        "aria-label": props.accessibilityLabel,
      });
    },
    Text: primitive("span"),
    View: primitive("div"),
    Pressable: primitive("button"),
    ActivityIndicator: primitive("span"),
    Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
      visible ? children : null,
    StyleSheet: { create: (value: unknown) => value, flatten },
    useColorScheme: () => state.scheme,
    useWindowDimensions: () => ({ width: 375, fontScale: state.fontScale }),
  };
});
vi.mock("@react-native-community/datetimepicker", () => ({
  default: (props: Record<string, any>) => {
    state.picker = props;
    return null;
  },
}));
vi.mock("expo-router", async () => {
  const { createElement } = await import("react");
  const Button = ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    createElement("button", { "aria-label": accessibilityLabel });
  return {
    Stack: {
      Toolbar: Object.assign(({ children }: { children: ReactNode }) => children, {
        Button,
      }),
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
const original = getUiLocale();
it("keeps regular actions unchanged and prominent choices accessible when disabled", () => {
  const regular = renderToStaticMarkup(
    createElement(UiButton, { label: "Regular", onPress: vi.fn() }),
  );
  const large = renderToStaticMarkup(
    createElement(UiButton, {
      label: "Large",
      size: "large",
      disabled: true,
      onPress: vi.fn(),
    }),
  );
  expect(regular).toContain("min-height:44px");
  expect(large).toContain("min-height:88px");
  expect(large).toContain('aria-disabled="true"');
});

it("keeps shared sheet action rows quiet while preserving destructive and disabled semantics", () => {
  state.scheme = "dark";
  const html = renderToStaticMarkup(createElement(UiButton, {
    label: "Remove",
    size: "row",
    variant: "destructive",
    detail: "Existing person",
    disabled: true,
    onPress: vi.fn(),
  }));
  expect(html).toContain("min-height:54px");
  expect(html).toContain("Existing person");
  expect(html).toContain(`color:${uiPalette("dark").destructive}`);
  expect(html).not.toContain(`background-color:${uiPalette("dark").destructiveSurface}`);
  expect(html).toContain('aria-disabled="true"');
});

it("keeps compact named selection quiet without shrinking its touch target", () => {
  const html = renderToStaticMarkup(
    createElement(UiChoiceChip, {
      label: "Preparation",
      compact: true,
      selected: true,
      onPress: vi.fn(),
    }),
  );
  expect(html).toContain("min-height:44px");
  expect(html).toContain("font-size:12px");
  expect(html).toContain(`background-color:${uiPalette("light").elevatedSurface}`);
  expect(html).not.toContain(`background-color:${uiPalette("light").accent};`);
});
afterEach(() => {
  setUiLocale(original);
  state.scheme = "light";
});
it("renders the disposable fixture with the same semantic controls and complete money in both locales/appearances", () => {
  for (const scheme of ["light", "dark"] as const)
    for (const locale of ["en", "zh-Hans"] as const) {
      state.scheme = scheme;
      setUiLocale(locale);
      const html = renderToStaticMarkup(createElement(UiFoundationFixture));
      expect(html).toContain(t("fixture.title"));
      expect(html).toContain(t("fixture.description"));
      expect(html).toContain(t("fixture.disabled"));
      expect(html).toContain(`aria-label="${t("fixture.nativeAction")}"`);
      expect(html).toContain(`background-color:${uiPalette(scheme).surface}`);
      expect(html).toContain(`color:${uiPalette(scheme).textPrimary}`);
      expect(html).toContain('aria-disabled="true"');
      expect(html).toContain("min-height:44px");
      for (const [minor, currency, scale] of [
        [123456, "NZD", 2],
        [-12345, "JPY", 0],
        [12345, "KWD", 3],
      ] as const)
        expect(html).toContain(
          `aria-label="${formatLedgerMoney(minor, currency, scale)}"`,
        );
    }
});
it("makes disabled and destructive content actions explicit", () => {
  const disabled = renderToStaticMarkup(
    createElement(UiButton, {
      label: t("fixture.disabled"),
      disabled: true,
      onPress: () => {
        throw new Error("disabled action");
      },
    }),
  );
  expect(disabled).toContain('disabled=""');
  expect(disabled).toContain('aria-disabled="true"');
  const destructive = renderToStaticMarkup(
    createElement(UiButton, {
      label: t("fixture.destructive"),
      variant: "destructive",
      onPress: () => undefined,
    }),
  );
  expect(destructive).toContain(`color:${uiPalette("light").destructive}`);
});

it("propagates both appearances/locales through inputs, choices and the native spinner without replacing callbacks or values", () => {
  const date = new Date(2026, 9, 3);
  const onChange = vi.fn();
  const ref = { current: null };
  for (const scheme of ["light", "dark"] as const)
    for (const locale of ["en", "zh-Hans"] as const) {
      state.scheme = scheme;
      setUiLocale(locale);
      const colors = uiPalette(scheme);
      renderToStaticMarkup(
        createElement(UiTextInput, {
          ref,
          editable: false,
          style: { color: colors.textPrimary },
          placeholder: t("fixture.input"),
        }),
      );
      expect(state.input.ref).toBe(ref);
      expect(state.input.placeholderTextColor).toBe(colors.textSecondary);
      expect(state.input.selectionColor).toBe(colors.accent);
      expect(state.input.keyboardAppearance).toBe(scheme);
      expect(state.input.style.at(-1).color).toBe(colors.disabled);
      renderToStaticMarkup(
        createElement(UiDatePicker, {
          mode: "date",
          display: "spinner",
          value: date,
          onChange,
        }),
      );
      expect(state.picker.value).toBe(date);
      expect(state.picker.onChange).toBe(onChange);
      expect(state.picker.themeVariant).toBe(scheme);
      expect(state.picker.textColor).toBe(colors.textPrimary);
      expect(state.picker.locale).toBe(getFormatLocale());
      const html = renderToStaticMarkup(
        createElement(UiChoiceChip, {
          label: t("fixture.choice"),
          selected: true,
          onPress: () => undefined,
        }),
      );
      expect(html).toContain(t("fixture.choice"));
      expect(html).toContain(`background-color:${colors.accent}`);
      const row = renderToStaticMarkup(
        createElement(UiFormRow, {
          label: t("fixture.date"),
          value: "2026-10-03",
          onPress: () => undefined,
        }),
      );
      expect(row).toContain(`background-color:${colors.surface}`);
      expect(row).toContain(t("fixture.date"));
    }
});

it("refreshes only the native text identity on hot font changes and preserves its props", () => {
  const props = { children: "Title", onPress: vi.fn(), accessibilityLabel: "Title" };
  state.fontScale = 1;
  const before = UiText(props);
  state.fontScale = 2.143;
  const enlarged = UiText(props);
  expect(enlarged.key).not.toBe(before.key);
  expect(enlarged.type).toBe(before.type);
  expect(enlarged.props).toEqual(before.props);
  expect(enlarged.props.allowFontScaling).not.toBe(false);
  state.fontScale = 1;
});

it("keeps default form-row inset while allowing captions to align with sibling fields", () => {
  const props = { label: "Dates", value: "Dec 30", onPress: vi.fn(), stacked: true };
  const regular = renderToStaticMarkup(createElement(UiFormRow, props));
  const aligned = renderToStaticMarkup(
    createElement(UiFormRow, { ...props, horizontalInset: 0 }),
  );
  expect(regular).toContain("padding-horizontal:14px");
  expect(aligned).toContain("padding-horizontal:0");
  expect(aligned).toContain("min-height:52px");
});

it("keeps ordinary action cards unchanged while compact Participants cards fit their content", () => {
  const props = {
    variant: "action" as const,
    label: "Participants",
    value: "QA",
    onPress: vi.fn(),
  };
  const regular = renderToStaticMarkup(createElement(UiFormRow, props));
  const compact = renderToStaticMarkup(
    createElement(UiFormRow, { ...props, compact: true }),
  );
  expect(regular).toContain("min-height:100px");
  expect(regular).toContain("flex-grow:1");
  expect(compact).toContain("min-height:64px");
  expect(compact).toContain("flex-grow:0");
});

it("renders a field accessory without losing the canonical value or disabled state", () => {
  const markup = renderToStaticMarkup(
    createElement(UiFormRow, {
      variant: "field",
      label: "Transport type",
      value: "Train",
      disabled: true,
      onPress: () => undefined,
      trailing: createElement("span", null, "chevron"),
    }),
  );
  expect(markup).toContain("Transport type");
  expect(markup).toContain("Train");
  expect(markup).toContain("chevron");
  expect(markup).toContain('aria-disabled="true"');
  expect(markup).toContain("flex-direction:row");
});

it("refreshes compact chip text measurement on hot font changes without resetting its action or selection", () => {
  const onPress = vi.fn();
  const props = { label: "Waiting (25)", selected: true, compact: true, onPress };
  let observed!: ReturnType<typeof UiChoiceChip>;
  function Probe() {
    observed = UiChoiceChip(props);
    return observed;
  }
  state.fontScale = 1;
  renderToStaticMarkup(createElement(Probe));
  const before = observed;
  state.fontScale = 1.353;
  renderToStaticMarkup(createElement(Probe));
  const after = observed;
  expect(after.props.onPress).toBe(onPress);
  expect(after.props.accessibilityState).toEqual(before.props.accessibilityState);
  expect(after.props.children.key).not.toBe(before.props.children.key);
  expect(after.props.children.props.children).toBe("Waiting (25)");
  expect(after.props.children.props.allowFontScaling).not.toBe(false);
  state.fontScale = 1;
});
