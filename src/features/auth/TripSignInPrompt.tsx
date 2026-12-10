import { StyleSheet, View } from "react-native";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { visual } from "@/ui/visual";

export function TripSignInPrompt({ message, onSignIn }: { message: string; onSignIn(): void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.content}>
      <UiText style={styles.message}>{message}</UiText>
      <UiButton label={t("navigation.signIn")} onPress={onSignIn} />
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  content: {
    alignSelf: "center",
    width: "100%",
    maxWidth: visual.authSignIn.contentMaxWidth,
    padding: visual.space.page,
    gap: visual.space.card,
  },
  message: { ...visual.type.row, color: colors.textSecondary },
});
