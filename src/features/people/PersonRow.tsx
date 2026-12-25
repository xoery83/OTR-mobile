import { personInitials } from "@/ui/personInitials";
import { Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import type { TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";

type Roster = Extract<TripPreparationSetup["members"], { state: "AVAILABLE" }>;
export type PersonPresentation = Pick<Roster["people"][number],
  "personId" | "isCurrentActor" | "connection" | "localState" | "role"> & { displayName: string; invitation?: "PENDING" | "EXPIRED" | "NOT_INVITED" };

export function PersonStatus({ person }: { person: PersonPresentation }) {
  const styles = useThemedStyles(createStyles);
  let connection: string | undefined;
  if (person.localState === "LOCAL_SYNC_BLOCKED") connection = t("tripMembers.syncNeedsAttention");
  else if (person.localState) connection = t("tripMembers.waitingToSync");
  else if (person.isCurrentActor && person.displayName.trim()) connection = t("people.rosterSelf");
  else if (person.connection === "CONNECTED" && !person.isCurrentActor) connection = t("tripMembers.connected");
  else if (person.connection === "NOT_CONNECTED") connection = t(person.invitation === "PENDING"
    ? "people.invitationPending" : person.invitation === "EXPIRED"
      ? "people.invitationExpired" : person.invitation === "NOT_INVITED"
        ? "tripHome.members.notInvited" : "tripMembers.notConnected");
  const role = person.role ? t(`people.role.${person.role}`) : undefined;
  const value = connection && role ? t("people.connectionRole", { status: connection, role }) : connection ?? role;
  return value ? <UiText style={styles.meta}>{value}</UiText> : null;
}

export function PersonAvatar({ name, connected, hidden, literal, stack, size = "row" }: {
  name: string;
  connected?: boolean;
  hidden?: boolean;
  literal?: boolean;
  stack?: "first" | "overlap";
  size?: "row" | "hero";
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const initial = literal ? name : personInitials(name);
  return (
    <View style={[
      styles.avatar,
      size === "hero" && styles.heroAvatar,
      connected && styles.connectedAvatar,
      stack && styles.stackedAvatar,
      stack === "overlap" && styles.overlap,
      stack && literal && styles.overflowAvatar,
    ]}
      accessible={!hidden} accessibilityLabel={hidden ? undefined : name}
      accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : undefined}>
      {initial
        ? <UiText style={[styles.initial, size === "hero" && styles.heroInitial]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{initial}</UiText>
        : <AppIcon name="person.fill" size={size === "hero" ? 28 : 16} color={colors.textSecondary} />}
    </View>
  );
}

export function PersonIdentity({ person, wrap = false }: { person: PersonPresentation; wrap?: boolean }) {
  const styles = useThemedStyles(createStyles);
  const name = person.displayName.trim() || t(person.isCurrentActor ? "ui.you" : "common.traveller");
  return (
    <>
      <PersonAvatar name={person.displayName} connected={person.connection === "CONNECTED" && !person.isCurrentActor} hidden />
      <View style={styles.identity}>
        <UiText style={styles.name} numberOfLines={wrap ? 2 : 1} accessibilityLabel={wrap ? name : undefined}>{name}</UiText>
        <PersonStatus person={person} />
      </View>
    </>
  );
}

export function PersonRow({ person, onActions }: {
  person: PersonPresentation;
  onActions?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  return onActions ? (
    <Pressable accessibilityRole="button" accessibilityHint={t("people.personActions")}
      onPress={onActions} style={styles.row}>
      <PersonIdentity person={person} />
      <View style={styles.disclosure} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <AppIcon name="ellipsis" size={20} color={colors.textSecondary} />
      </View>
    </Pressable>
  ) : <View style={styles.row}><PersonIdentity person={person} /></View>;
}

const createStyles = (c: UiColors) => StyleSheet.create({
  row: { minHeight: 59, flexDirection: "row", alignItems: "center", gap: visual.space.row,
    paddingVertical: visual.space.heading, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.separator },
  avatar: { height: 38, width: 38, borderRadius: visual.radius.pill, backgroundColor: c.controlTrack,
    alignItems: "center", justifyContent: "center" },
  heroAvatar: { width: 72, height: 72 },
  heroInitial: visual.type.tripHeroTitle,
  stackedAvatar: { borderWidth: 2, borderColor: c.surface },
  overlap: { marginStart: -8 },
  overflowAvatar: { minWidth: 38, width: "auto", paddingHorizontal: 5 },
  connectedAvatar: { backgroundColor: c.selected },
  identity: { flex: 1, minWidth: 0 },
  initial: { ...visual.type.meta, color: c.textSecondary },
  name: { ...visual.type.row, color: c.textPrimary },
  meta: { ...visual.type.meta, color: c.textSecondary },
  disclosure: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
});
