import { Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "./AppIcon";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
export function StartTripChoices({
  onImport,
  onCreate,
  onPlanWithAi,
  inline = false,
}: {
  onImport(): void;
  onCreate(): void;
  onPlanWithAi?(): void;
  inline?: boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const choices = [
    { labelKey: "actionIsland.importPlans", hint: inline ? "myTrips.importHint" : "createTripV2.importHint", icon: "doc.badge.arrow.up", onPress: onImport },
    { labelKey: "actionIsland.createManually", hint: inline ? "myTrips.createHint" : "createTripV2.manualHint", icon: inline ? "calendar" : "map", onPress: onCreate },
    ...(onPlanWithAi ? [{ labelKey: "myTrips.planWithAi", hint: "myTrips.planWithAiHint", icon: "sparkles", onPress: onPlanWithAi } as const] : []),
  ] as const;
  return (
    <View style={inline ? styles.inlineContent : styles.content}>
      {choices.map(({ labelKey, hint, icon, onPress }) => (
        <Pressable
          key={labelKey}
          accessibilityRole="button"
          accessibilityLabel={t(labelKey)}
          accessibilityHint={t(hint)}
          onPress={onPress}
          style={[styles.row, inline && styles.inlineRow, onPress === onPlanWithAi && styles.aiRow]}
        >
          <View style={styles.icon}>
            <AppIcon name={icon} color={colors.accent} size={24} />
          </View>
          <View style={styles.copy}>
            <UiText style={styles.title}>{t(labelKey)}</UiText>
            <UiText style={styles.meta}>{t(hint)}</UiText>
          </View>
          <AppIcon name="chevron.right" color={inline ? colors.accent : colors.textSecondary} size={16} />
        </Pressable>
      ))}
    </View>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    content: { padding: visual.space.page, gap: visual.space.card },
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 88,
      gap: visual.space.card,
      padding: visual.space.card,
      backgroundColor: colors.surface,
      borderRadius: visual.radius.card,
    },
    inlineContent: { gap: visual.space.card },
    inlineRow: { minHeight: 70, backgroundColor: colors.surface },
    aiRow: { backgroundColor: colors.accentSurface },
    icon: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accentSurface,
      borderRadius: visual.radius.card,
    },
    copy: { flex: 1, gap: visual.space.heading },
    title: { ...visual.type.row, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
  });
