import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { router, useFocusEffect, useNavigation } from "expo-router";
import { StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readTripMemberProfileDisplayNames } from "@/data/repositories/tripMemberProfileDisplayNameRepository";
import type { TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import { TripMembersSheet } from "@/features/day-feed/TripMembersSheet";
import type { AddTravelerInput } from "@/features/people/AddTravelerSheet";
import { PersonAvatar, PersonIdentity, PersonRow } from "@/features/people/PersonRow";
import { hydrateOutgoingPersonInvitations, readObservedOutgoingPersonInvitations, subscribeOutgoingPersonInvitations } from "@/features/people/outgoingPersonInvitationProjection";
import { type OutgoingPersonInvite } from "@/features/people/useOutgoingPersonInvitations";
import { hydrateTripInvitationReviews, readTripInvitationReviews, subscribeTripInvitationReviews } from "@/features/people/tripInvitationReviewProjection";
import { useCachedTripInvitationState } from "@/features/people/useCachedTripInvitation";
import { UiButton, UiText } from "@/ui/controls";
import { formatUiNumber, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import { rememberTargetedInvitePresentation } from "@/features/people/targetedInvitePresentation";
import { TripHomeWidgetActions } from "./TripHomeWidgetActions";
import type { TripHomeWidget } from "./TripHomeWidgetHost";

type Roster = Extract<TripPreparationSetup["members"], { state: "AVAILABLE" }>;
type Person = Roster["people"][number];
type Section = "members" | "invitation" | "add";
type Props = {
  tripId: string | null;
  tripName?: string;
  generation: number;
  eligible: boolean;
  past?: boolean;
  setup: TripPreparationSetup | null;
  setupReady: boolean;
  showInvitation: boolean;
  now: number;
  recentAddAt?: number;
  onSetup?(setup: TripPreparationSetup): void;
  onAddTraveler?(input: AddTravelerInput): Promise<void>;
};

const recentWindowMs = 30 * 60 * 1000;

function canInvitePerson(person: Person) {
  return !person.isCurrentActor && !person.localState && person.connection === "NOT_CONNECTED";
}

function invitationFor(personId: string, invites: readonly OutgoingPersonInvite[], now: number, canSeeAll: boolean) {
  const rows = invites.filter(invite => invite.personId === personId);
  const live = rows.find(invite => invite.status === "PENDING" && Date.parse(invite.expiresAt) > now);
  if (live) return { status: "PENDING" as const, live };
  if (rows.some(invite => invite.status === "PENDING" || invite.status === "EXPIRED"))
    return { status: "EXPIRED" as const };
  if (canSeeAll && rows.length === 0 && invites.length < 100) return { status: "NOT_INVITED" as const };
}

export function useTripHomeMembersWidget({
  tripId, tripName, generation, eligible, past = false, setup, setupReady, showInvitation, now, recentAddAt, onSetup, onAddTraveler,
}: Props): (TripHomeWidget & { openAddTraveler?: () => void }) | null | undefined {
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
  const [profileNames, setProfileNames] = useState<{ scope: string; names: ReadonlyMap<string, string> }>();
  const canManageInvitations = showInvitation && roster?.canManageTravelers === true;
  const accountId = context?.accountId;
  const hasInviteTargets = !!roster?.people.some(canInvitePerson);
  useFocusEffect(useCallback(() => {
    if (!canManageInvitations || past || !hasInviteTargets || !tripId || !accountId) return;
    let active = true;
    void hydrateOutgoingPersonInvitations(
      { accountId, tripId, generation },
      () => active,
    ).catch(() => {});
    return () => { active = false; };
  }, [accountId, canManageInvitations, generation, hasInviteTargets, past, tripId]));
  const linkedViewer = showInvitation && roster?.people.find(person =>
    person.isCurrentActor && person.connection === "CONNECTED" && !person.localState);
  const unnamedPeerIds = roster?.people.filter(person => !person.isCurrentActor &&
    person.connection === "CONNECTED" && !person.localState && !person.displayName.trim())
    .map(person => person.personId).sort();
  const profileScope = scope && linkedViewer && unnamedPeerIds?.length
    ? JSON.stringify([scope, linkedViewer.personId, unnamedPeerIds]) : null;
  useFocusEffect(useCallback(() => {
    if (!profileScope || !tripId || !accountId) return;
    let active = true;
    void readTripMemberProfileDisplayNames({ accountId, tripId, generation }).then(names => {
      if (active && generation === getAccountGeneration()) setProfileNames({ scope: profileScope, names });
    }).catch(() => {});
    return () => { active = false; };
  }, [accountId, generation, profileScope, tripId]));
  const canReview = canManageInvitations;
  useEffect(() => {
    if (!canReview || !context) return;
    let current = true;
    void hydrateTripInvitationReviews(context, () => current).catch(() => {});
    return () => { current = false; };
  }, [canReview, context]);

  const readReviews = () => readTripInvitationReviews(canReview ? context : undefined);
  const reviews = useSyncExternalStore(subscribeTripInvitationReviews, readReviews, readReviews)
    .filter(review => review.expiresAt > now);
  const readInvitations = () => readObservedOutgoingPersonInvitations(canManageInvitations && !past ? context : undefined);
  const invitations = useSyncExternalStore(subscribeOutgoingPersonInvitations, readInvitations, readInvitations);
  const canManagePeople = !showInvitation || roster?.canManageTravelers === true || roster?.canAddTravelersOffline === true;
  const frame = { roster, scope, canReview, canManageInvitations, past,
    onAddTraveler: canManagePeople ? onAddTraveler : undefined,
    canOpenInvitation: canManageInvitations || Boolean(cachedInvitation && roster?.people.some(
      person => person.isCurrentActor && (person.role === "owner" || person.role === "organizer"),
    )),
  };
  const current = useRef<typeof frame | null>(null);
  useLayoutEffect(() => {
    current.current = frame;
    return () => { current.current = null; };
  });
  if (!roster || !scope || !tripId) return withinScope && !setupReady ? undefined : null;
  const isCurrent = () => current.current?.scope === scope && navigation.isFocused() && getAccountGeneration() === generation;
  const invitePerson = (personId: string) => {
    const latest = current.current;
    if (!isCurrent() || latest?.scope !== scope || !latest.roster || !latest.canManageInvitations ||
        latest.past || !context) return;
    const person = latest.roster.people.find(row => row.personId === personId);
    if (!person || !canInvitePerson(person)) return;
    rememberTargetedInvitePresentation({ context, person, tripName });
    router.push({ pathname: "/directed-invite", params: { tripId, personId } });
  };
  const open = (section: Section) => {
    if (!isCurrent() || (section === "invitation" && !current.current?.canOpenInvitation) ||
        (section === "add" && (!current.current?.onAddTraveler || current.current.past))) return;
    setOpened({ scope, section });
  };
  const openInvitation = () => {
    if (!isCurrent() || current.current?.past) return;
    if (!showInvitation) router.push("/foundation");
    else open("invitation");
  };
  const openReview = (requestId: string) => {
    const frame = current.current;
    if (frame?.scope !== scope || !frame.canReview || !navigation.isFocused() || getAccountGeneration() !== generation ||
        !readTripInvitationReviews(context).some(row => row.requestId === requestId && row.expiresAt > Date.now())) return;
    router.push({ pathname: "/trip-invitations/resolve", params: { tripId, requestId } });
  };
  const openAddTraveler = !past && frame.onAddTraveler ? () => open("add") : undefined;
  const visible = opened?.scope === scope;
  const signals: NonNullable<TripHomeWidget["signals"]>[number][] = past ? [] : reviews.map(review => ({ priority: 0, at: null, expiresAt: review.expiresAt }));
  for (const at of past ? [] : [recentAddAt, cachedInvitation?.issuedAt]) {
    if (at !== undefined && at <= now && at + recentWindowMs > now)
      signals.push({ priority: 1, at, expiresAt: at + recentWindowMs });
  }
  const nextInviteExpiry = Math.min(...(invitations ?? []).flatMap(invite => {
    const expiry = Date.parse(invite.expiresAt);
    return invite.status === "PENDING" && expiry > now ? [expiry] : [];
  }));
  return {
    id: "members",
    openAddTraveler,
    title: t("tripHome.members.title"),
    ...(reviews.length ? { badge: reviews.length } : {}),
    ...(signals.length ? { signals } : {}),
    ...(Number.isFinite(nextInviteExpiry) ? { presentationExpiresAt: nextInviteExpiry } : {}),
    content: (
      <>
        <TripHomeMembersContent roster={roster} guest={!showInvitation} past={past} now={now}
          profileDisplayNames={profileScope && profileNames?.scope === profileScope ? profileNames.names : undefined}
          invitations={invitations} reviewCount={reviews.length}
          onOpenReview={reviews.length ? () => openReview(reviews[0].requestId) : undefined}
          onOpenMembers={() => open("members")}
          onOpenAdd={openAddTraveler}
          onOpenInvitation={!past && (!showInvitation || frame.canOpenInvitation) ? openInvitation : undefined}
          onInvitePerson={canManageInvitations && !past ? invitePerson : undefined} />
        <TripMembersSheet visible={visible} tripId={tripId} tripName={tripName} members={visible ? roster : null}
          accountId={showInvitation ? context?.accountId : undefined}
          initialSection={visible && opened.section !== "members" ? opened.section : undefined}
          onClose={() => setOpened(value => value?.scope === scope ? null : value)} onSetup={onSetup}
          onInvitePerson={canManageInvitations ? personId => invitePerson(personId) : undefined} onAddTraveler={frame.onAddTraveler ? async input => {
            const now = current.current;
            if (now?.scope !== scope || !now.onAddTraveler || getAccountGeneration() !== generation)
              throw Error("PEOPLE_CONTEXT_CHANGED");
            await now.onAddTraveler(input);
          } : undefined} />
      </>
    ),
  };
}

function TripHomeMembersContent({
  roster, guest, past, now, profileDisplayNames, invitations, reviewCount, onOpenReview, onOpenMembers, onOpenAdd,
  onOpenInvitation, onInvitePerson,
}: {
  roster: Roster;
  guest: boolean;
  past: boolean;
  now: number;
  profileDisplayNames?: ReadonlyMap<string, string>;
  invitations?: readonly OutgoingPersonInvite[];
  reviewCount: number;
  onOpenReview?(): void;
  onOpenMembers(): void;
  onOpenAdd?(): void;
  onOpenInvitation?(): void;
  onInvitePerson?(personId: string): void;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const people = roster.people;
  const self = people.find(person => person.isCurrentActor);
  const selfOnly = !past && people.length === 1 && Boolean(self);
  const traveler = !guest && !roster.canManageTravelers && !roster.canAddTravelersOffline &&
    self?.role !== "owner" && self?.role !== "organizer";
  const joined = guest ? 0 : people.filter(person => person.connection === "CONNECTED" && !person.localState).length;
  const notJoined = guest ? 0 : people.filter(person => person.connection === "NOT_CONNECTED" && !person.localState).length;
  const everyone = people.length > 1 && joined === people.length;
  const title = selfOnly ? "tripHome.members.together" : past || traveler || guest
    ? "tripHome.members.companions" : "tripHome.members.title";
  const name = (person: Person) => {
    const fallback = person.isCurrentActor ? roster.selfDisplayName
      : person.connection === "CONNECTED" && !person.localState ? profileDisplayNames?.get(person.personId) : undefined;
    return person.displayName.trim() || fallback?.trim() || t(person.isCurrentActor ? "ui.you" : "common.traveller");
  };
  const avatars = self ? [self, ...people.filter(person => !person.isCurrentActor)] : people;
  const inviteRows = !selfOnly && !onOpenReview && onInvitePerson && invitations
    ? people.filter(canInvitePerson).flatMap(person => {
        const invitation = invitationFor(person.personId, invitations, now, roster.canManageLinkedMembers === true);
        return invitation ? [{ person, invitation }] : [];
      }).slice(0, 3) : [];
  const managers = !selfOnly && traveler ? people.filter(person => !person.isCurrentActor &&
    person.connection === "CONNECTED" && (person.role === "owner" || person.role === "organizer")).slice(0, 3) : [];
  const actions = [
    ...(onOpenAdd ? [{ key: "add", label: t("tripHome.members.addPeople"), icon: "person.badge.plus" as const, press: onOpenAdd }] : []),
    ...(onOpenInvitation ? [{ key: "invite", label: t("tripHome.members.invitePeople"), icon: "link" as const, press: onOpenInvitation }] : []),
  ];
  if (!guest && !selfOnly && !everyone && actions.length === 2) actions.reverse();

  return (
    <View style={styles.content}>
      <View style={styles.spread}>
        <View style={styles.header}>
          <AppIcon name="person.2" size={20} color={colors.accent} />
          <UiText accessibilityRole="header" style={styles.heading}>{t(title)}</UiText>
        </View>
        {!selfOnly ? <UiButton size="compact" variant="text" label={t("ui.viewAll")} onPress={onOpenMembers} /> : null}
      </View>
      {onOpenReview ? (
        <View style={styles.review}>
          <View style={styles.header}>
            <AppIcon name="person.badge.clock" size={20} color={colors.warning} />
            <UiText style={styles.warning}>{t(reviewCount === 1 ? "tripHome.members.joinRequest.one" : "tripHome.members.joinRequest.many", {
              count: formatUiNumber(reviewCount),
            })}</UiText>
          </View>
          <UiButton variant="text" label={t("tripHome.members.review")} onPress={onOpenReview} />
        </View>
      ) : null}
      {selfOnly ? (
        <UiText style={styles.meta}>{t(guest ? "tripHome.members.guestGuidance" : "tripHome.members.guidance")}</UiText>
      ) : (
        <>
          <View style={styles.summary}>
            <View style={styles.avatars}>
              {avatars.slice(0, 5).map((person, index) => (
                <PersonAvatar
                  key={person.personId}
                  name={name(person)}
                  connected={!guest && person.connection === "CONNECTED" && !person.localState}
                  stack={index === 0 ? "first" : "overlap"}
                />
              ))}
              {avatars.length > 5 ? (
                <PersonAvatar
                  name={t("tripHome.members.moreAvatars", { count: formatUiNumber(avatars.length - 5) })}
                  stack="overlap"
                  literal
                />
              ) : null}
            </View>
            <UiText style={styles.name}>{t(people.length === 1 ? "tripHome.members.people.one" : "tripHome.members.people.many", {
              count: formatUiNumber(people.length),
            })}</UiText>
          </View>
          {!past && !guest && !traveler && everyone ? (
            <View style={styles.header}>
              <AppIcon name="checkmark.circle" size={16} color={colors.accent} />
              <UiText style={styles.name}>{t("tripHome.members.everyoneJoined")}</UiText>
            </View>
          ) : !past && !guest && !traveler && (notJoined > 0 || joined > 0) ? (
            <UiText style={styles.meta}>{t(notJoined > 0 ? "tripHome.members.connectionCounts" : "tripHome.members.joinedCount", {
              joined: formatUiNumber(joined), ...(notJoined > 0 ? { notJoined: formatUiNumber(notJoined) } : {}),
            })}</UiText>
          ) : null}
          {managers.map(person => <PersonRow key={person.personId} person={{ ...person, displayName: name(person) }} />)}
          {inviteRows.map(({ person, invitation }) => (
            <View key={person.personId} style={styles.person}>
              <PersonIdentity person={{ ...person, displayName: name(person), invitation: invitation.status }} wrap />
              <UiButton size="compact" variant="secondary"
                label={t(invitation.status === "PENDING" ? "people.targetedInvite.view" : invitation.status === "EXPIRED"
                  ? "tripHome.members.inviteAgain" : "tripMembers.invite")}
                accessibilityLabel={t(invitation.status === "PENDING" ? "people.targetedInvite.viewPerson"
                  : invitation.status === "EXPIRED" ? "tripHome.members.invitePersonAgain" : "tripHome.members.invitePerson", { name: name(person) })}
                onPress={() => onInvitePerson?.(person.personId)} />
            </View>
          ))}
        </>
      )}
      <TripHomeWidgetActions actions={actions} />
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  content: { gap: visual.space.card },
  spread: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: visual.space.heading },
  header: { flexDirection: "row", alignItems: "center", flexShrink: 1, gap: visual.space.heading },
  heading: { ...visual.type.section, color: colors.textPrimary, flexShrink: 1 },
  meta: { ...visual.type.meta, color: colors.textSecondary },
  warning: { ...visual.type.row, color: colors.warning, flexShrink: 1 },
  review: { backgroundColor: colors.warningSurface, padding: visual.space.card,
    borderRadius: visual.radius.control, alignItems: "flex-start" },
  name: { ...visual.type.row, color: colors.textPrimary },
  summary: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: visual.space.heading },
  avatars: { flexDirection: "row", alignItems: "center" },
  person: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
});
