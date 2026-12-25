import { StyleSheet, View, useWindowDimensions } from "react-native";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

export function TripHomeLoading({ includeHero = false }: { includeHero?: boolean }) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { height } = useWindowDimensions();
  return (
    <View
      style={styles.frame}
      accessible
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      accessibilityLabel={t("dayFeed.loading")}
    >
      {includeHero ? (
        <View style={[styles.hero, { minHeight: height * 0.32 }]}>
          <View style={[styles.line, styles.heroTitle]} />
          <View style={[styles.line, styles.heroDate]} />
        </View>
      ) : null}
      <View style={styles.workspace}>
        <View style={styles.tabs}>
          <View style={[styles.line, styles.tab]} />
          <View style={[styles.line, styles.shortTab]} />
        </View>
        <View style={styles.card}>
          <View style={[styles.line, styles.cardHeading]} />
          <View style={styles.cardBody}>
            <View style={[styles.line, styles.cardDetail]} />
            <View style={[styles.line, styles.cardDetailShort]} />
          </View>
        </View>
      </View>
    </View>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    frame: { gap: visual.space.section },
    hero: {
      justifyContent: "flex-end",
      paddingHorizontal: visual.space.page,
      paddingBottom: visual.space.card,
      gap: visual.space.heading,
      experimental_backgroundImage: [{
        type: "linear-gradient",
        // ui-foundation-exception: string -- Native gradient direction identifier.
        direction: "to bottom",
        colorStops: [{ color: colors.background, positions: ["0%"] },
          { color: colors.accentSurface, positions: ["100%"] }],
      }],
    },
    heroTitle: { width: "40%", height: 19, backgroundColor: colors.surface, opacity: 0.78 },
    heroDate: { width: "27%", height: 10, backgroundColor: colors.surface, opacity: 0.62 },
    workspace: { gap: visual.space.card, paddingHorizontal: visual.space.page },
    line: { borderRadius: visual.radius.pill, backgroundColor: colors.controlTrack },
    tabs: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: visual.space.heading },
    tab: { width: 65, height: 20 },
    shortTab: { width: 43, height: 20 },
    card: { padding: visual.space.page, gap: visual.space.section, borderRadius: visual.radius.hero, backgroundColor: colors.surface },
    cardHeading: { width: "35%", height: 15 },
    cardBody: { gap: visual.space.heading, paddingBottom: visual.space.card },
    cardDetail: { width: "72%", height: 8 },
    cardDetailShort: { width: "46%", height: 8 },
  });
