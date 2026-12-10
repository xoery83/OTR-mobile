import { isValidElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { StartTripChoices } from "./StartTripSheet";

vi.mock("react-native", () => ({
  Pressable: "button",
  View: "div",
  StyleSheet: { create: (value: unknown) => value },
}));
vi.mock("./AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/controls", () => ({ UiText: "span" }));
vi.mock("@/ui/locale", () => ({ t: (key: string) => key }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => {} }));
vi.mock("@/ui/theme", () => ({
  useUiTheme: () => ({}),
  useThemedStyles: (make: (colors: object) => unknown) => make({}),
}));

it("offers Import and Create as distinct actions in the hosted chooser", () => {
  const onImport = vi.fn();
  const onCreate = vi.fn();
  const view = StartTripChoices({ onImport, onCreate });
  const choices = (view.props.children as ReactElement<{
    accessibilityLabel: string;
    onPress(): void;
  }>[][]).flat().filter(isValidElement);
  expect(choices.map((choice) => choice.props.accessibilityLabel)).toEqual([
    "actionIsland.importPlans",
    "actionIsland.createManually",
  ]);
  choices[0].props.onPress();
  expect(onImport).toHaveBeenCalledOnce();
  expect(onCreate).not.toHaveBeenCalled();
  choices[1].props.onPress();
  expect(onCreate).toHaveBeenCalledOnce();
  expect(onImport).toHaveBeenCalledOnce();
});
