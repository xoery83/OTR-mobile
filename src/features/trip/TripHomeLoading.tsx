import { StyleSheet, View, useWindowDimensions } from "react-native";
import { DayReadSkeleton } from "@/features/day-feed/DayReadSkeleton";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

// Shares the Home cover, tab row, and widget geometry before local reads resolve.
export function TripHomeLoading({ includeHero = false }: { includeHero?: boolean }) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { height } = useWindowDimensions();
  return (
    <View style={styles.frame}>
      {includeHero ? <View style={[styles.hero, { minHeight: height * 0.32 }]} /> : null}
      <View
        style={styles.workspace}
        accessible
        accessibilityRole="progressbar"
        accessibilityState={{ busy: true }}
        accessibilityLabel={t("dayFeed.loading")}
      >
        <View style={styles.tabs} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.tab} />
          <View style={styles.tab} />
          <View style={styles.tab} />
        </View>
        <View style={styles.card} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <UiText style={styles.loading}>{t("dayFeed.loading")}</UiText>
          <DayReadSkeleton compact />
        </View>
      </View>
    </View>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    frame: { gap: visual.space.section },
    hero: { backgroundColor: colors.controlTrack },
    workspace: { gap: visual.space.card, paddingHorizontal: visual.space.page },
    tabs: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: visual.space.heading },
    tab: { width: 56, height: 24, borderRadius: visual.radius.pill, backgroundColor: colors.controlTrack },
    card: { gap: visual.space.card, padding: visual.space.page, borderRadius: visual.radius.hero, backgroundColor: colors.surface },
    loading: { ...visual.type.section, color: colors.textSecondary },
  });
