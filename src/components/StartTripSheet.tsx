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
}: {
  onImport(): void;
  onCreate(): void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  return (
    <View style={styles.content}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("actionIsland.importPlans")}
        onPress={onImport}
        style={styles.row}
      >
        <View style={styles.icon}>
          <AppIcon name="doc.badge.arrow.up" color={colors.accent} size={24} />
        </View>
        <View style={styles.copy}>
          <UiText style={styles.title}>{t("actionIsland.importPlans")}</UiText>
          <UiText style={styles.meta}>{t("createTripV2.importHint")}</UiText>
        </View>
        <AppIcon name="chevron.right" color={colors.textSecondary} size={16} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("actionIsland.createManually")}
        onPress={onCreate}
        style={styles.row}
      >
        <View style={styles.icon}>
          <AppIcon name="map" color={colors.accent} size={24} />
        </View>
        <View style={styles.copy}>
          <UiText style={styles.title}>{t("actionIsland.createManually")}</UiText>
          <UiText style={styles.meta}>{t("createTripV2.manualHint")}</UiText>
        </View>
        <AppIcon name="chevron.right" color={colors.textSecondary} size={16} />
      </Pressable>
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
