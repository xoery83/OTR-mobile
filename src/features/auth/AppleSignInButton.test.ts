import { expect, it, vi } from "vitest";
import { AppleSignInButton } from "./AppleSignInButton";
import { setUiLocale, type UiLocale } from "@/ui/locale";
import appleEnglish from "../../../browser/auth-consent/apple-continue-en.png";
import appleChinese from "../../../browser/auth-consent/apple-continue-zh.png";

vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useState: () => [true, vi.fn()],
  useEffect: vi.fn(),
}));
vi.mock("react-native", () => ({
  Image: "Image", Pressable: "Pressable", View: "View",
  StyleSheet: { create: (value: unknown) => value },
}));
vi.mock("@/ui/theme", () => ({ useUiAppearance: () => "light" }));
vi.mock("@/ui/useUiLocale", async () => {
  const { getUiLocale } = await import("@/ui/locale");
  return { useUiLocale: getUiLocale };
});

it.each([
  ["en", appleEnglish, "Continue with Apple"],
  ["zh-Hans", appleChinese, "通过 Apple 继续"],
] as const)("uses the existing official %s artwork and matching accessibility label", (locale: UiLocale, artwork, label) => {
  setUiLocale(locale);
  try {
    const onPress = vi.fn();
    const button = AppleSignInButton({ pill: true, height: 52, disabled: false, onPress })!.props.children[0];
    expect(button.props.accessibilityLabel).toBe(label);
    expect(button.props.children.props.source).toBe(artwork);
    expect(button.props.children.props.style.height).toBe(52);
    button.props.onPress();
    expect(onPress).toHaveBeenCalledOnce();
  } finally {
    setUiLocale("en");
  }
});
