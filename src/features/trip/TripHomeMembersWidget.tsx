import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { router, useNavigation } from "expo-router";
import { StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import { TripMembersSheet } from "@/features/day-feed/TripMembersSheet";
import type { AddTravelerInput } from "@/features/people/AddTravelerSheet";
import { readTripInvitationReviews, subscribeTripInvitationReviews } from "@/features/people/tripInvitationReviewProjection";
import { useCachedTripInvitationState } from "@/features/people/useCachedTripInvitation";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiNumber, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import type { TripHomeWidget } from "./TripHomeWidgetHost";

type Roster = Extract<TripPreparationSetup["members"], { state: "AVAILABLE" }>;
type Person = Roster["people"][number];
type Section = "members" | "invitation";
type Props = {
  tripId: string | null;
  generation: number;
  eligible: boolean;
  setup: TripPreparationSetup | null;
  setupReady: boolean;
  showInvitation: boolean;
  now: number;
  recentAddAt?: number;
  onSetup?(setup: TripPreparationSetup): void;
  onAddTraveler?(input: AddTravelerInput): Promise<void>;
};

const recentWindowMs = 30 * 60 * 1000;

export function tripHomeMembersRoster(roster: Roster, allowInvitations: boolean) {
  const canInvite = (person: Person) => allowInvitations && roster.canManageTravelers === true &&
    !person.isCurrentActor && !person.localState && person.connection === "NOT_CONNECTED";
  const joined = roster.people.filter(person => person.connection === "CONNECTED");
  // An absent connection observation on a registered roster cannot prove that an account is unlinked.
  const notJoined = roster.people.filter(person => person.connection === "NOT_CONNECTED" ||
    (person.connection !== "CONNECTED" && (Boolean(person.localState) || !allowInvitations)));
  joined.sort((a, b) => Number(b.isCurrentActor) - Number(a.isCurrentActor));
  notJoined.sort((a, b) => Number(canInvite(b)) - Number(canInvite(a)));
  return { joined, notJoined, canInvite };
}

export function useTripHomeMembersWidget({
  tripId, generation, eligible, setup, setupReady, showInvitation, now, recentAddAt, onSetup, onAddTraveler,
}: Props): TripHomeWidget | null | undefined {
  useUiLocale();
  const navigation = useNavigation();
  const withinScope = eligible && tripId !== null && generation === getAccountGeneration();
  const context = setup?.context;
  const roster = withinScope && context?.tripId === tripId && context.generation === generation &&
    setup?.members.state === "AVAILABLE" ? setup.members : null;
  const cacheTripId = showInvitation && roster ? tripId ?? undefined : undefined;
  const cachedInvitation = useCachedTripInvitationState(cacheTripId, true);
  const scope = roster ? JSON.stringify([tripId, context?.accountId, generation]) : null;
  const [opened, setOpened] = useState<{ scope: string; section: Section } | null>(null);
  const canReview = showInvitation && roster?.canManageTravelers === true;
  const readReviews = () => readTripInvitationReviews(canReview ? context : undefined);
  const reviews = useSyncExternalStore(subscribeTripInvitationReviews, readReviews, readReviews)
    .filter(review => review.expiresAt > now);
  const frame = { roster, scope, showInvitation, canReview, onAddTraveler, canOpenInvitation: showInvitation &&
    (roster?.canManageTravelers === true || Boolean(cachedInvitation)) };
  const current = useRef<typeof frame | null>(null);
  useLayoutEffect(() => {
    current.current = frame;
    return () => { current.current = null; };
  });
  if (!roster || !scope || !tripId) return withinScope && !setupReady ? undefined : null;
  const rows = tripHomeMembersRoster(roster, showInvitation);
  const canManageInvitations = showInvitation && roster.canManageTravelers === true;
  const invitePerson = (personId: string) => {
    const now = current.current;
    if (now?.scope !== scope || !now.roster || getAccountGeneration() !== generation) return;
    const person = now.roster.people.find(row => row.personId === personId);
    if (person && tripHomeMembersRoster(now.roster, now.showInvitation).canInvite(person))
      router.push({ pathname: "/directed-invite", params: { tripId, personId } });
  };
  const open = (section: Section) => {
    if (current.current?.scope !== scope || !navigation.isFocused() || getAccountGeneration() !== generation ||
        (section === "invitation" && !current.current.canOpenInvitation)) return;
    setOpened({ scope, section });
  };
  const openReview = (requestId: string) => {
    const frame = current.current;
    if (frame?.scope !== scope || !frame.canReview || !navigation.isFocused() || getAccountGeneration() !== generation ||
        !readTripInvitationReviews(context).some(row => row.requestId === requestId && row.expiresAt > Date.now())) return;
    router.push({ pathname: "/trip-invitations/resolve", params: { tripId, requestId } });
  };
  const visible = opened?.scope === scope;
  const signals: NonNullable<TripHomeWidget["signals"]>[number][] = reviews.map(review => ({ priority: 0, at: null, expiresAt: review.expiresAt }));
  for (const at of [recentAddAt, cachedInvitation?.issuedAt]) {
    if (at !== undefined && at <= now && at + recentWindowMs > now)
      signals.push({ priority: 1, at, expiresAt: at + recentWindowMs });
  }
  return {
    id: "members",
    title: t("tripHome.members.title"),
    ...(reviews.length ? { badge: reviews.length } : {}),
    ...(signals.length ? { signals } : {}),
    content: (
      <>
        <TripHomeMembersContent roster={roster} rows={rows} reviewCount={reviews.length}
          onOpenReview={reviews.length ? () => openReview(reviews[0].requestId) : undefined} onOpenMembers={() => open("members")}
          onOpenInvitation={frame.canOpenInvitation ? () => open("invitation") : undefined}
          onInvitePerson={canManageInvitations ? personId => { if (navigation.isFocused()) invitePerson(personId); } : undefined} />
        <TripMembersSheet visible={visible} tripId={tripId} members={visible ? roster : null}
          accountId={showInvitation ? context?.accountId : undefined} initialSection={visible && opened.section === "invitation" ? "invitation" : undefined}
          onClose={() => setOpened(value => value?.scope === scope ? null : value)} onSetup={onSetup}
          onInvitePerson={canManageInvitations ? invitePerson : undefined} onAddTraveler={onAddTraveler ? async input => {
            const now = current.current;
            if (now?.scope !== scope || !now.onAddTraveler || getAccountGeneration() !== generation)
              throw Error("PEOPLE_CONTEXT_CHANGED");
            await now.onAddTraveler(input);
          } : undefined} />
      </>
    ),
  };
}

function TripHomeMembersContent({ roster, rows, reviewCount, onOpenReview, onOpenMembers, onOpenInvitation, onInvitePerson }: {
  roster: Roster;
  rows: ReturnType<typeof tripHomeMembersRoster>;
  reviewCount: number;
  onOpenReview?(): void;
  onOpenMembers(): void;
  onOpenInvitation?(): void;
  onInvitePerson?(personId: string): void;
}) {
  const styles = useThemedStyles(createStyles);
  const name = (person: Person) => (person.isCurrentActor ? roster.selfDisplayName?.trim() : undefined) ||
    person.displayName.trim() || t(person.isCurrentActor ? "ui.you" : "common.traveller");
  return (
    <UiSection title={t("tripHome.members.title")}>
      <View style={styles.content}>
        <View style={styles.metrics}>
          {([
            ["tripHome.members.people", roster.people.length],
            ["tripHome.members.joined", rows.joined.length],
            ["tripHome.members.notJoined", rows.notJoined.length],
          ] as const).map(([label, count]) => (
            <View key={label} style={styles.metric}>
              <UiText style={styles.count}>{formatUiNumber(count)}</UiText>
              <UiText style={styles.meta}>{t(label)}</UiText>
            </View>
          ))}
        </View>
        {onOpenReview ? (
          <View style={styles.person}>
            <View style={styles.identity}>
              <UiText style={styles.name}>{t(reviewCount === 1 ? "tripHome.members.joinRequest.one" : "tripHome.members.joinRequest.many", { count: formatUiNumber(reviewCount) })}</UiText>
              <UiText style={styles.meta}>{t("people.claimResolution.pendingReview")}</UiText>
            </View>
            <UiButton variant="secondary" label={t("tripHome.members.review")} onPress={onOpenReview} />
          </View>
        ) : null}
        {rows.notJoined.length ? (
          <View style={styles.group}>
            <UiText accessibilityRole="header" style={styles.heading}>{t("tripHome.members.notYetJoined")}</UiText>
            {rows.notJoined.slice(0, 3).map(person => (
              <View key={person.personId} style={styles.person}>
                <MemberAvatar name={name(person)} hidden />
                <View style={styles.identity}>
                  <UiText style={styles.name}>{name(person)}</UiText>
                  {person.localState || person.connection === "NOT_CONNECTED" ? (
                    <UiText style={styles.meta}>{t(person.localState === "LOCAL_SYNC_BLOCKED" ? "tripMembers.syncNeedsAttention" :
                      person.localState ? "tripMembers.waitingToSync" : "tripMembers.notConnected")}</UiText>
                  ) : null}
                </View>
                {rows.canInvite(person) && onInvitePerson ? <UiButton variant="text" label={t("tripMembers.invite")}
                  accessibilityLabel={t("tripHome.members.invitePerson", { name: name(person) })}
                  onPress={() => onInvitePerson(person.personId)} /> : null}
              </View>
            ))}
          </View>
        ) : null}
        {rows.joined.length ? (
          <View style={styles.group}>
            <UiText accessibilityRole="header" style={styles.heading}>{t("tripHome.members.joinedPeople")}</UiText>
            <View style={styles.avatars}>{rows.joined.slice(0, 5).map(person => (
              <MemberAvatar key={person.personId} name={name(person)} />
            ))}</View>
          </View>
        ) : null}
        <View style={styles.actions}>
          {onOpenInvitation ? <UiButton variant="secondary" label={t("tripHome.members.invitePeople")} onPress={onOpenInvitation} /> : null}
          <UiButton variant="text" label={t("tripHome.members.viewAll")} onPress={onOpenMembers} />
        </View>
      </View>
    </UiSection>
  );
}

function MemberAvatar({ name, hidden }: { name: string; hidden?: true }) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const initial = Array.from(name)[0]?.toLocaleUpperCase();
  return (
    <View accessible={!hidden} accessibilityLabel={hidden ? undefined : name} accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : undefined} style={styles.avatar}>
      {initial ? <UiText style={styles.initial} numberOfLines={1}>{initial}</UiText> :
        <AppIcon name="person.fill" size={16} color={colors.textSecondary} />}
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  content: { gap: visual.space.page },
  metrics: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: visual.space.heading },
  metric: { flexGrow: 1 },
  count: { ...visual.type.metric, color: colors.textPrimary },
  group: { gap: visual.space.heading },
  heading: { ...visual.type.row, color: colors.textPrimary },
  meta: { ...visual.type.meta, color: colors.textSecondary },
  person: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  identity: { flex: 1 },
  name: { ...visual.type.row, color: colors.textPrimary },
  avatars: { flexDirection: "row", flexWrap: "wrap", gap: visual.space.heading },
  avatar: { height: 36, width: 36, borderRadius: visual.radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.controlTrack },
  initial: { ...visual.type.action, color: colors.textSecondary },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: visual.space.heading },
});
