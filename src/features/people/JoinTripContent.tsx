import { StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import type { InvitationPreviewResult } from "@/data/api/tripInvitationPreviewTransport";

export function JoinTripContent({ preview, account, canSwitch, canRecover, onAccept, onSwitch, onRetry, onDiscard, hasPrevious, joined, onOpenTrip, offline }: {
  preview: InvitationPreviewResult | null;
  account?: { name?: string; identifier?: string };
  canSwitch: boolean;
  canRecover: boolean;
  onAccept(): void;
  onSwitch(): void;
  onRetry(): void;
  onDiscard(): void;
  hasPrevious: boolean;
  joined: boolean;
  offline?: boolean;
  onOpenTrip(): void;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const summary = preview?.status === "VALID" ? preview : null;
  const end = summary?.endDate;
  const start = summary?.startDate;
  const days = start && end ? (Date.parse(end) - Date.parse(start)) / 86400000 + 1 : null;
  const dates = [start, end && end !== start ? end : undefined].flatMap(date => date ? [
    formatUiDate(new Date(`${date}T00:00:00Z`), { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }),
  ] : []).join(" – ");
  const terminal = preview?.status === "EXPIRED" || preview?.status === "UNAVAILABLE";
  return (
    <View style={styles.column}>
      <View style={styles.intro}>
        <View style={styles.badge}>
          {summary?.issuerName ? <UiText style={styles.initial}>{Array.from(summary.issuerName.trim())[0]}</UiText>
            : <AppIcon name={terminal ? "link" : "person.2"} color={colors.accent} size={24} />}
        </View>
        <UiText accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
          {t(preview?.status === "EXPIRED" ? "people.directedClaim.expired"
            : preview?.status === "UNAVAILABLE" ? "people.pendingClaim.invalidLink"
              : summary?.issuerName ? "people.joinTrip.invitedBy" : "people.joinTrip.generic", { name: summary?.issuerName ?? "" })}
        </UiText>
      </View>
      {summary && (summary.tripName || summary.destination || start || end || summary.people !== undefined) ? (
        <UiSection>
          {summary.tripName ? <UiText accessibilityRole="header" style={styles.trip}>{summary.tripName}</UiText> : null}
          {summary.destination ? <UiText style={styles.detail}>{summary.destination}</UiText> : null}
          {start || end ? <UiText style={styles.detail}>{dates}</UiText> : null}
          {days && days > 0 ? <UiText style={styles.detail}>{t("people.joinTrip.days", { count: days })}</UiText> : null}
          {summary.people !== undefined ? <UiText style={styles.detail}>{t("people.joinTrip.people", { count: summary.people })}</UiText> : null}
        </UiSection>
      ) : null}
      {!terminal && preview?.status === "TEMPORARY" ? (
        <UiSection><UiText style={styles.detail}>{t(offline ? "people.claimResolution.offline" : "people.joinTrip.temporary")}</UiText>
          <UiButton label={t("people.joinTrip.retry")} onPress={onRetry} variant="text" />
        </UiSection>
      ) : null}
      {!preview ? <UiText accessibilityLiveRegion="polite" style={styles.centered}>{t("people.claimResolution.loading")}</UiText> : null}
      {joined ? (
        <UiSection>
          <UiText accessibilityRole="header" style={styles.trip}>{t("people.claimResolution.joined")}</UiText>
          <UiButton label={t("people.claimResolution.openTrip")} onPress={onOpenTrip} />
        </UiSection>
      ) : preview && (!terminal || canRecover) ? account ? (
        <>
          <UiSection title={t("people.joinTrip.account")}>
            <View style={styles.account}>
              <View style={styles.badge}>
                {account.name ? <UiText style={styles.initial}>{Array.from(account.name)[0]}</UiText>
                  : <AppIcon name="person.crop.circle" color={colors.accent} size={24} />}
              </View>
              <View style={styles.accountCopy}>
                <UiText style={styles.trip}>{account.name ?? t("common.currentAccount")}</UiText>
                {account.identifier ? <UiText style={styles.detail}>{account.identifier}</UiText> : null}
              </View>
              <AppIcon name="checkmark.circle" color={colors.accent} />
            </View>
          </UiSection>
          {canSwitch ? <UiButton label={t("people.joinTrip.another")} variant="text" onPress={onSwitch} /> : null}
          {(summary || canRecover) ? <UiButton label={t(canRecover ? "people.joinTrip.continueOriginal" : "people.joinTrip.accept")} onPress={onAccept} /> : null}
          {summary && !canRecover ? <UiText style={styles.centered}>{t("people.joinTrip.identityHelp")}</UiText> : null}
        </>
      ) : summary ? (
        <UiSection title={t("people.joinTrip.guest")}>
          <UiText style={styles.detail}>{t("people.joinTrip.guestHelp")}</UiText>
          <UiButton label={t("people.pendingClaim.signIn")} onPress={onSwitch} />
        </UiSection>
      ) : null : null}
      {hasPrevious ? <UiSection><UiText style={styles.detail}>{t("people.pendingClaim.previousLink")}</UiText>
        <UiButton label={t("people.pendingClaim.discardLink")} variant="text" onPress={onDiscard} />
      </UiSection> : null}
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  column: { width: "100%", maxWidth: 500, alignSelf: "center", padding: visual.space.page, gap: visual.space.card, backgroundColor: colors.background },
  intro: { alignItems: "center", gap: visual.space.card },
  badge: { width: 52, height: 52, borderRadius: visual.radius.pill, backgroundColor: colors.selected, alignItems: "center", justifyContent: "center" },
  initial: { ...visual.type.section, color: colors.accent },
  title: { ...visual.type.section, color: colors.textPrimary, textAlign: "center" },
  trip: { ...visual.type.row, color: colors.textPrimary },
  detail: { ...visual.type.meta, color: colors.textSecondary },
  centered: { ...visual.type.meta, color: colors.textSecondary, textAlign: "center" },
  account: { flexDirection: "row", alignItems: "center", gap: visual.space.card },
  accountCopy: { flex: 1, gap: 4 },
});
