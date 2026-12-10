import { Image, Pressable, StyleSheet, View } from "react-native";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { appleSignInBackground, appleSignInForeground, googleSignInPalette } from "@/ui/palette";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
// Apple’s official logo-only artwork includes padding for the full button height.
import appleMark from "../../../assets/apple-sign-in-mark.png";
import googleMark from "../../../assets/google-sign-in-mark.png";

export function ProviderSignInPill({ provider, height, disabled, onPress }: {
  provider: "apple" | "google";
  height: number;
  disabled: boolean;
  onPress(): void;
}) {
  useUiLocale();
  const apple = provider === "apple";
  const label = t(apple ? "auth.continueApple" : "auth.continueGoogle");
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        apple ? styles.appleButton : styles.googleButton,
        { minHeight: height },
        (pressed || disabled) && styles.muted,
      ]}
    >
      <View style={styles.markSlot} accessible={false}>
        <Image
          accessible={false}
          resizeMode="contain"
          source={apple ? appleMark : googleMark}
          style={apple ? { width: height, height } : styles.googleMark}
        />
      </View>
      <UiText
        style={[styles.label, apple ? styles.appleLabel : styles.googleLabel]}
        maxFontSizeMultiplier={visual.authSignIn.providerTitleScale}
      >
        {label}
      </UiText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: visual.space.page,
    paddingVertical: visual.space.heading,
    gap: visual.space.heading,
    borderRadius: visual.radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  appleButton: { backgroundColor: appleSignInBackground, borderColor: appleSignInBackground },
  googleButton: { backgroundColor: googleSignInPalette.background, borderColor: googleSignInPalette.border },
  markSlot: { width: 18, height: 18, alignItems: "center", justifyContent: "center" },
  googleMark: { width: 15, height: 15, borderRadius: visual.radius.pill, backgroundColor: googleSignInPalette.markBackground },
  label: { ...visual.type.row, fontSize: visual.authSignIn.providerTitleSize, flexShrink: 1, textAlign: "center" },
  appleLabel: { color: appleSignInForeground },
  googleLabel: { color: googleSignInPalette.text },
  muted: { opacity: 0.65 },
});
