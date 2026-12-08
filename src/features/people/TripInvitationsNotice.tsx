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
  const pending = invitations?.pending.filter((row) => !tripId || row.tripId === tripId) ?? [];
  const continuation = invitations?.continuation;
  const hasContinuation = Boolean(continuation && (!tripId || continuation.tripId === tripId));
  const count = pending.filter(row => row.inviteId !== continuation?.inviteId).length;
  if (!enabled || (!count && !hasContinuation)) return null;
  const label = t(count ? "people.directedInvite.tripInvitations" : "people.pendingClaim.continuePrevious");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? t("people.directedInvite.pendingCount", { count }) : label}
      onPress={() => router.push({ pathname: "/trip-invitations", params: tripId ? { tripId } : {} })}
      style={styles.row}
    >
      <AppIcon name="envelope" size={18} color={colors.accent} />
      <UiText style={styles.title}>{label}</UiText>
      {count ? <UiText style={styles.status}>{t("people.directedInvite.pendingCountShort", { count })}</UiText> : null}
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
  status: { flexShrink: 1, color: colors.textSecondary, ...visual.type.meta },
});
