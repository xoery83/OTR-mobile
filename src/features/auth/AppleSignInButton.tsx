/* eslint-disable @typescript-eslint/no-require-imports -- older QA binaries lack this native module */
import { useEffect, useState, type ReactNode } from "react";
import { Image, Pressable, View, StyleSheet } from "react-native";
import { loadNativeApple } from "@/data/auth/appleSignIn";
import { useUiAppearance } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { appleSignInBackground } from "@/ui/palette";
import appleEnglish from "../../../browser/auth-consent/apple-continue-en.png";
import appleChinese from "../../../browser/auth-consent/apple-continue-zh.png";

export function AppleSignInButton({
  disabled,
  height = 48,
  pill = false,
  onPress,
  overlay,
}: {
  disabled: boolean;
  height?: number;
  pill?: boolean;
  onPress(): void;
  overlay?: ReactNode;
}) {
  const appearance = useUiAppearance();
  const locale = useUiLocale();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let active = true;
    void loadNativeApple()
      ?.isAvailableAsync()
      .then((value) => {
        if (active) setAvailable(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!available) return null;
  if (pill) {
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("auth.continueApple")}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onPress}
          style={({ pressed }) => [
            styles.pill, { height, borderRadius: height / 2 },
            (pressed || disabled) && styles.muted,
          ]}
        >
          <Image
            accessible={false}
            source={locale === "zh-Hans" ? appleChinese : appleEnglish}
            resizeMode="contain"
            style={{ height, aspectRatio: 320 / 52 }}
          />
        </Pressable>
        {overlay}
      </View>
    );
  }
  const sdk =
    require("expo-apple-authentication") as typeof import("expo-apple-authentication");
  return (
    <View pointerEvents={disabled ? "none" : "auto"} accessibilityState={{ disabled }}>
      <sdk.AppleAuthenticationButton
        buttonType={sdk.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={
          appearance === "dark"
            ? sdk.AppleAuthenticationButtonStyle.WHITE
            : sdk.AppleAuthenticationButtonStyle.BLACK
        }
        cornerRadius={visual.radius.control}
        style={[styles.button, { height }]}
        onPress={() => {
          if (!disabled) onPress();
        }}
      />
      {overlay}
    </View>
  );
}
const styles = StyleSheet.create({
  button: { width: "100%" },
  pill: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: appleSignInBackground,
  },
  muted: { opacity: 0.65 },
});
