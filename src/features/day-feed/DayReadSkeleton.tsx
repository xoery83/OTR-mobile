import { StyleSheet, View } from "react-native";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

// Presentation only; placeholder shapes never stand in for business facts or actions.
export function DayReadSkeleton({
  compact = false,
  layout = "detail",
}: {
  compact?: boolean;
  layout?: "detail" | "feed";
}) {
  useUiLocale();
  const s = useThemedStyles(styles);
  return (
    <View
      testID={
        layout === "feed"
          ? "day-feed-skeleton"
          : compact
            ? "day-widget-skeleton"
            : "day-detail-skeleton"
      }
      accessible
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      accessibilityLabel={t("dayFeed.loading")}
      style={s.root}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={s.root}
      >
        {layout === "feed" ? (
          <>
            <View style={s.title} />
            <View style={[s.line, s.short]} />
            {[0, 1, 2].map((row) => (
              <View key={row} style={s.feedRow}>
                <View style={[s.line, s.feedClock]} />
                <View style={s.feedRowContent}>
                  <View style={[s.line, s.medium]} />
                  <View style={[s.line, s.short]} />
                </View>
              </View>
            ))}
          </>
        ) : (
          <>
            <View style={[s.line, s.short]} />
            {!compact ? <View style={s.title} /> : null}
            <View style={[!compact && s.card, s.content]}>
              <View style={s.line} />
              <View style={[s.line, s.medium]} />
              <View style={[s.line, s.short]} />
            </View>
            {!compact ? (
              <>
                <View style={[s.card, s.content]}>
                  <View style={[s.line, s.short]} />
                  <View style={[s.line, s.medium]} />
                </View>
                <View style={s.actions}>
                  <View style={[s.card, s.action]} />
                  <View style={[s.card, s.action]} />
                </View>
              </>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}
const styles = (c: UiColors) =>
  StyleSheet.create({
    root: { gap: visual.space.row },
    line: {
      height: 14,
      width: "90%",
      backgroundColor: c.controlTrack,
      borderRadius: visual.radius.control,
    },
    short: { width: "32%" },
    medium: { width: "66%" },
    title: {
      height: 32,
      width: "64%",
      backgroundColor: c.controlTrack,
      borderRadius: visual.radius.control,
      marginBottom: visual.space.heading,
    },
    card: { backgroundColor: c.surface, borderRadius: visual.radius.association },
    content: { padding: visual.space.page, gap: visual.space.row },
    feedRow: {
      flexDirection: "row",
      gap: visual.space.card,
      paddingVertical: visual.space.row,
      borderBottomColor: c.separator,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    feedClock: { width: 42 },
    feedRowContent: { flex: 1, gap: visual.space.heading },
    actions: { flexDirection: "row", gap: visual.space.row },
    action: { flex: 1, height: 64 },
  });
