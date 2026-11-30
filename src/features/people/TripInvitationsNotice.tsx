import { router } from "expo-router";
import { Pressable, StyleSheet } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { useTripInvitations } from "./useTripInvitations";

export function TripInvitationsNotice({ enabled = true, tripId }: { enabled?: boolean; tripId?: string }) {
  const invitations = useTripInvitations(enabled);
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const count = invitations?.pending.filter((row) => !tripId || row.tripId === tripId).length ?? 0;
  if (!enabled || !count) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("people.directedInvite.pendingCount", { count })}
      onPress={() => router.push({ pathname: "/trip-invitations", params: tripId ? { tripId } : {} })}
      style={styles.row}
    >
      <AppIcon name="envelope" size={18} color={colors.accent} />
      <UiText style={styles.title}>{t("people.directedInvite.tripInvitations")}</UiText>
      <UiText>{count}</UiText>
      <AppIcon name="chevron.right" size={14} color={colors.textSecondary} />
    </Pressable>
  );
}
const createStyles = (colors: UiColors) => StyleSheet.create({
  row: {
    minHeight: 44, flexDirection: "row", alignItems: "center",
    paddingHorizontal: visual.space.card, gap: visual.space.heading,
    backgroundColor: colors.surface, borderRadius: visual.radius.card,
  },
  title: { flex: 1, color: colors.textPrimary, ...visual.type.row },
});
