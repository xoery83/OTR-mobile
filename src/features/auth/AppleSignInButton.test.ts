import { expect, it, vi } from "vitest";
import { AppleSignInButton } from "./AppleSignInButton";
import { GoogleSignInPill } from "./GoogleSignInButton";
import { ProviderSignInPill } from "./ProviderSignInPill";
import { setUiLocale } from "@/ui/locale";

vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useState: () => [true, vi.fn()],
  useEffect: vi.fn(),
}));
vi.mock("react-native", () => ({
  Image: "Image", Pressable: "Pressable", View: "View",
  StyleSheet: { create: (value: unknown) => value },
}));
vi.mock("@/ui/controls", () => ({ UiText: "Text", UiButton: "Button" }));
vi.mock("@/ui/theme", () => ({ useUiAppearance: () => "light" }));
vi.mock("@/ui/useUiLocale", async () => {
  const { getUiLocale } = await import("@/ui/locale");
  return { useUiLocale: getUiLocale };
});

it.each([
  ["en", "Continue with Apple", "Continue with Google"],
  ["zh-Hans", "通过 Apple 继续", "使用 Google 继续"],
] as const)("uses identically sized text and localized labels for both %s providers", (locale, appleLabel, googleLabel) => {
  setUiLocale(locale);
  try {
    const onApple = vi.fn();
    const onGoogle = vi.fn();
    const appleButton = AppleSignInButton({ pill: true, height: 52, disabled: false, onPress: onApple })!.props.children[0];
    const googleButton = GoogleSignInPill({ minHeight: 52, disabled: false, onPress: onGoogle });
    expect(appleButton.type).toBe(ProviderSignInPill);
    expect(googleButton.type).toBe(ProviderSignInPill);

    const apple = ProviderSignInPill(appleButton.props);
    const google = ProviderSignInPill(googleButton.props);
    expect(apple.props.accessibilityLabel).toBe(appleLabel);
    expect(google.props.accessibilityLabel).toBe(googleLabel);
    expect(apple.props.children[1].props.children).toBe(appleLabel);
    expect(google.props.children[1].props.children).toBe(googleLabel);
    expect(apple.props.children[1].props.style[0]).toBe(google.props.children[1].props.style[0]);
    expect(apple.props.children[1].props.style[0].fontSize).toBe(17);
    expect(apple.props.children[1].props.maxFontSizeMultiplier).toBe(google.props.children[1].props.maxFontSizeMultiplier);
    expect(apple.props.style({ pressed: false })[2].minHeight).toBe(52);
    expect(google.props.style({ pressed: false })[2].minHeight).toBe(52);
    apple.props.onPress();
    google.props.onPress();
    expect(onApple).toHaveBeenCalledOnce();
    expect(onGoogle).toHaveBeenCalledOnce();
  } finally {
    setUiLocale("en");
  }
});
