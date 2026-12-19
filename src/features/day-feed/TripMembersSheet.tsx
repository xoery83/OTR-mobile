import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { useEffect, useState, useLayoutEffect, useRef } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import { UiText } from "@/ui/controls";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { router, useNavigation } from "expo-router";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { readTripPreparationSetupRepository, type TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  hostedTripMembersEnabled,
  tripMembersInvocations,
  type TripMembersProps,
} from "./hostedTripMembers";
import { AddTravelerSheet } from "@/features/people/AddTravelerSheet";
import { PersonRow, type PersonPresentation } from "@/features/people/PersonRow";
import { ActionSheetRow, PersonActionSheet } from "@/features/people/PersonActionSheet";

export function TripMembersSheet({
  accountId,
  onSetup,
  ...props
}: TripMembersProps & {
  onSetup?(setup: TripPreparationSetup): void;
}) {
  const { tripId, visible } = props;
  const generation = getAccountGeneration();
  const refreshPeople = useRef<(refreshTravelerAuthority?: true) => void>(() => undefined);
  useLayoutEffect(() => {
    if (!visible || !accountId || !tripId || !onSetup) return;
    let active = true;
    let request = 0;
    const refresh = (freshAuthority = true) => {
      const ticket = ++request;
      void readTripPreparationSetupRepository()
        .then(repository => repository.read(tripId, freshAuthority ? { refreshTravelerAuthority: true } : undefined))
        .then(setup => {
          if (active && ticket === request && generation === getAccountGeneration() &&
              setup.context.tripId === tripId && setup.context.accountId === accountId &&
              setup.context.generation === generation) onSetup(setup);
        }).catch(() => undefined);
    };
    refreshPeople.current = (refreshTravelerAuthority) => refresh(refreshTravelerAuthority === true);
    refresh();
    const stop = subscribeLedgerOperationalSyncCompletion(event => {
      if (event.accountId === accountId && event.generation === generation &&
          generation === getAccountGeneration() && event.journeyIds.includes(tripId)) refresh();
    });
    return () => {
      active = false;
      refreshPeople.current = () => undefined;
      stop();
    };
  }, [accountId, generation, onSetup, tripId, visible]);
  if (!props.visible) return null;
  const entry = {
    ...props,
    accountId,
    memberManagement: Boolean(props.onInvitePerson),
    onPeopleChanged: (refreshTravelerAuthority?: true) => refreshPeople.current(refreshTravelerAuthority),
    onInvitePerson: props.members?.state === "AVAILABLE" && props.members.canManageTravelers
      ? props.onInvitePerson
      : undefined,
  };
  return hostedTripMembersEnabled && props.tripId ? (
    <HostedPeopleLauncher {...entry} />
  ) : (
    <VisiblePeopleSheet {...entry} />
  );
}

function HostedPeopleLauncher(props: TripMembersProps) {
  const navigation = useNavigation();
  const current = useRef(props);
  const invocation = useRef<string | undefined>(undefined);
  const generation = getAccountGeneration();
  useLayoutEffect(() => {
    current.current = {
      ...props,
      onInvitePerson: props.onInvitePerson ? personId => {
        if (navigation.isFocused() && generation === getAccountGeneration())
          props.onInvitePerson?.(personId);
      } : undefined,
    };
    tripMembersInvocations.update(invocation.current, current.current);
  }, [generation, navigation, props]);
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (!alive || !navigation.isFocused() || current.current.tripId !== props.tripId ||
          generation !== getAccountGeneration()) return;
      invocation.current = tripMembersInvocations.stage(current.current);
      if (invocation.current)
        router.push({
          pathname: "/trip-members-sheet",
          params: { invocation: invocation.current },
        });
    });
    return () => {
      alive = false;
      tripMembersInvocations.release(invocation.current);
      invocation.current = undefined;
    };
  }, [props.tripId, generation, navigation]);
  return null;
}

function VisiblePeopleSheet({
  visible,
  members,
  onClose,
  onAddTraveler,
  onInvitePerson,
  initialSection,
}: TripMembersProps) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const [adding, setAdding] = useState(initialSection === "add");
  const [selected, setSelected] = useState<PersonPresentation | null>(null);
  const roster = visible && members?.state === "AVAILABLE" ? members : null;
  return (
    <Modal
      visible={visible}
      presentationStyle="pageSheet"
      animationType="slide"
      allowSwipeDismissal
      onRequestClose={onClose}
    >
      <SafeAreaView edges={["bottom"]} style={styles.sheet}>
        <SheetHeader
          wrapActions
          title={t("people.title")}
          safeTop={false}
          onLeft={onClose}
          rightLabel={t("people.addTraveler")}
          rightDisabled={!roster || !onAddTraveler}
          onRight={() => {
            if (roster && onAddTraveler) setAdding(true);
          }}
        />
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.sheet}>
          <TripMembersRoster
            members={roster}
            onSelect={onInvitePerson ? setSelected : undefined}
            canSelect={person => !person.isCurrentActor && !person.localState &&
              person.connection === "NOT_CONNECTED" && Boolean(onInvitePerson)}
          />
        </ScrollView>
        {selected && onInvitePerson ? (
          <PersonActionSheet person={selected} busy={false} onClose={() => setSelected(null)}>
            <ActionSheetRow icon="person.badge.plus" label={t("people.inviteToTrip")} onPress={() => {
              setSelected(null);
              onInvitePerson(selected.personId);
            }} />
          </PersonActionSheet>
        ) : null}
        {onAddTraveler ? (
          <AddTravelerSheet
            visible={adding}
            onClose={() => setAdding(false)}
            onSave={onAddTraveler}
          />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}
export function TripMembersRoster({ members, profileDisplayNames, confirmedOwnName, onSelect, canSelect, invitationStatus }: {
  members: TripMembersProps["members"];
  profileDisplayNames?: ReadonlyMap<string, string>;
  confirmedOwnName?: string | null;
  onSelect?(person: PersonPresentation): void;
  canSelect?(person: PersonPresentation): boolean;
  invitationStatus?(personId: string): PersonPresentation["invitation"];
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const roster = members?.state === "AVAILABLE" ? members : null;
  const frame = { roster, onSelect, canSelect };
  const latest = useRef<typeof frame | null>(frame);
  useLayoutEffect(() => {
    latest.current = frame;
    return () => { latest.current = null; };
  });
  if (!roster) return <View style={styles.content}><UiText style={styles.meta}>{t("tripForm.membersUnknown")}</UiText></View>;
  const count = roster.people.length;
  const people = t(count === 1 ? "tripForm.peopleCount.one" : "tripForm.peopleCount.many", { count: formatUiNumber(count) });
  const connected = roster.people.filter(person => !person.localState && person.connection === "CONNECTED").length;
  const allObserved = roster.people.every(person => person.connection || person.localState);
  return (
    <View style={styles.content}>
      <UiText style={styles.meta}>{allObserved ? t("people.rosterCount", { people, connected: formatUiNumber(connected) }) : people}</UiText>
      {[...roster.people].sort((left, right) => Number(right.isCurrentActor) - Number(left.isCurrentActor)).map(person => {
        const fallback = person.isCurrentActor ? roster.selfDisplayName
          : person.connection === "CONNECTED" ? profileDisplayNames?.get(person.personId) : undefined;
        const tripName = person.isCurrentActor && confirmedOwnName !== undefined
          ? confirmedOwnName : person.displayName;
        const displayName = tripName?.trim() || fallback?.trim() || "";
        const item = { ...person, displayName, invitation: invitationStatus?.(person.personId) };
        return <PersonRow key={person.personId} person={item}
          onActions={onSelect && canSelect?.(item) ? () => {
            if (latest.current === frame && canSelect(item)) onSelect(item);
          } : undefined} />;
      })}
    </View>
  );
}
const createStyles = (c: UiColors) => StyleSheet.create({
  sheet: { flex: 1, backgroundColor: c.background },
  content: { paddingHorizontal: visual.space.page, paddingTop: visual.space.heading },
  meta: { ...visual.type.meta, color: c.textSecondary },
});
