import { Alert, Modal, ScrollView, StyleSheet, View } from "react-native";
import { useEffect, useState, useLayoutEffect, useRef } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import { UiButton, UiText } from "@/ui/controls";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { AppIcon } from "@/components/AppIcon";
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
import { createUuid } from "@/domain/localId";
import { recoverStaleTripTraveler } from "@/data/repositories/tripPersonCloudCreateRepository";
import { AddTravelerSheet } from "@/features/people/AddTravelerSheet";

export function TripMembersSheet({
  accountId,
  onSetup,
  ...props
}: TripMembersProps & {
  accountId?: string;
  onSetup?(setup: TripPreparationSetup): void;
}) {
  const { tripId, visible } = props;
  const generation = getAccountGeneration();
  useLayoutEffect(() => {
    if (!visible || !accountId || !tripId || !onSetup) return;
    let active = true;
    let request = 0;
    const refresh = () => {
      const ticket = ++request;
      void readTripPreparationSetupRepository()
        .then(repository => repository.read(tripId, { refreshTravelerAuthority: true }))
        .then(setup => {
          if (active && ticket === request && generation === getAccountGeneration() &&
              setup.context.tripId === tripId && setup.context.accountId === accountId &&
              setup.context.generation === generation) onSetup(setup);
        }).catch(() => undefined);
    };
    refresh();
    const stop = subscribeLedgerOperationalSyncCompletion(event => {
      if (event.accountId === accountId && event.generation === generation &&
          generation === getAccountGeneration() && event.journeyIds.includes(tripId)) refresh();
    });
    return () => {
      active = false;
      stop();
    };
  }, [accountId, generation, onSetup, tripId, visible]);
  if (!props.visible) return null;
  const entry = {
    ...props,
    memberManagement: Boolean(props.onInvitePerson),
    onRecoverPerson: accountId && tripId && onSetup &&
      props.members?.state === "AVAILABLE" && props.members.canManageTravelers
      ? async (personId: string, operationId: string, isCurrent: () => boolean) => {
          const origin = { accountId, tripId, generation };
          const current = () => isCurrent() && generation === getAccountGeneration();
          await recoverStaleTripTraveler(origin, personId, operationId, current);
          if (!current()) return;
          const repository = await readTripPreparationSetupRepository();
          const updated = await repository.read(tripId);
          if (current() && updated.context.accountId === accountId &&
              updated.context.tripId === tripId && updated.context.generation === generation)
            onSetup(updated);
        }
      : undefined,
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
  tripId,
  members,
  onClose,
  onAddTraveler,
  onInvitePerson,
  onRecoverPerson,
}: TripMembersProps) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const [adding, setAdding] = useState(false);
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
            recoveryScopeKey={tripId}
            onRecoverPerson={onRecoverPerson}
            onInvitePerson={
              onInvitePerson
                ? (personId) => {
                    onClose();
                    onInvitePerson(personId);
                  }
                : undefined
            }
          />
        </ScrollView>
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
export function TripMembersRoster({
  members,
  onInvitePerson,
  onManagePerson,
  onRecoverPerson,
  recoveryScopeKey,
}: Pick<TripMembersProps, "members" | "onInvitePerson" | "onRecoverPerson"> & {
  recoveryScopeKey?: string;
  onManagePerson?(person: { personId: string; displayName: string }): void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const roster = members?.state === "AVAILABLE" ? members : null;
  const frame = { roster, onInvitePerson, onRecoverPerson, recoveryScopeKey };
  const recovery = useRef<{ personId: string; operationId: string } | null>(null);
  const [recovering, setRecovering] = useState<string>();
  const latest = useRef<typeof frame | null>(frame);
  useLayoutEffect(() => {
    latest.current = frame;
    return () => {
      latest.current = null;
    };
  });
  return (
    <View style={styles.content}>
      {roster ? (
        <>
          <UiText style={styles.meta}>
            {t(roster.people.length === 1 ? "tripForm.peopleCount.one" : "tripForm.peopleCount.many", {
              count: formatUiNumber(roster.people.length),
            })}
          </UiText>
          {[...roster.people].sort((left, right) =>
            Number(right.isCurrentActor) - Number(left.isCurrentActor)
          ).map(person => {
            const displayName = (person.isCurrentActor ? roster.selfDisplayName : undefined) ||
              person.displayName.trim();
            const name = displayName || t("ui.you");
            const pending = Boolean(person.localState);
            const stale = person.localState === "LOCAL_SYNC_STALE";
            const canRecover = !person.isCurrentActor && stale && Boolean(onRecoverPerson);
            const confirmRecovery = () => {
              if (!canRecover || recovery.current) return;
              const confirmationGeneration = getAccountGeneration();
              Alert.alert(t("tripMembers.recover"), t("tripMembers.recoverConfirm", { name }), [
                { text: t("common.cancel"), style: "cancel" },
                { text: t("tripMembers.recover"), onPress: () => {
                  const current = () => confirmationGeneration === getAccountGeneration() &&
                    latest.current?.recoveryScopeKey === recoveryScopeKey &&
                    Boolean(latest.current?.onRecoverPerson &&
                    latest.current.roster?.people.some(row =>
                      row.personId === person.personId && row.localState === "LOCAL_SYNC_STALE"));
                  const action = latest.current?.onRecoverPerson;
                  if (!action || !current() || recovery.current) return;
                  const attempt = { personId: person.personId, operationId: createUuid() };
                  recovery.current = attempt;
                  setRecovering(attempt.personId);
                  void action(attempt.personId, attempt.operationId, current)
                    .catch((error: unknown) => {
                      if (current()) Alert.alert(t(
                        error instanceof Error && error.message === "PERSON_RECOVERY_WAITING"
                          ? "tripMembers.recoverWaiting" : "tripMembers.recoverFailed",
                      ));
                    })
                    .finally(() => {
                      if (recovery.current === attempt) recovery.current = null;
                      if (latest.current) setRecovering(undefined);
                    });
                } },
              ]);
            };
            const canInvite = !person.isCurrentActor && !pending &&
              person.connection === "NOT_CONNECTED" && Boolean(onInvitePerson);
            return (
              <View key={person.personId} style={styles.person}>
                <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  {displayName ? (
                    <UiText style={styles.initial}>{Array.from(name)[0]?.toLocaleUpperCase()}</UiText>
                  ) : <AppIcon name="person.fill" size={16} color={colors.textSecondary} />}
                </View>
                <View style={styles.identity}>
                  <UiText style={styles.name}>{name}</UiText>
                  {person.isCurrentActor && displayName && !roster.selfDisplayName ? (
                    <UiText style={styles.meta}>{t("ui.you")}</UiText>
                  ) : null}
                  {!person.isCurrentActor && (pending || person.connection) ? (
                    <UiText style={styles.meta}>{t(stale || person.localState === "LOCAL_SYNC_BLOCKED" ? "tripMembers.syncNeedsAttention" :
                      pending ? "tripMembers.waitingToSync" :
                      person.connection === "CONNECTED" ? "tripMembers.connected" : "tripMembers.notConnected")}</UiText>
                  ) : null}
                </View>
                {canRecover ? (
                  <UiButton variant="text" label={t("tripMembers.recover")}
                    disabled={recovering !== undefined} onPress={confirmRecovery} />
                ) : null}
                {!canRecover && !person.isCurrentActor && onInvitePerson && (pending || canInvite) ? (
                  <UiButton variant="text" label={t("tripMembers.invite")} disabled={!canInvite}
                    onPress={() => {
                      if (latest.current === frame && canInvite) onInvitePerson(person.personId);
                    }} />
                ) : null}
                {!person.isCurrentActor && !pending && person.connection === "CONNECTED" &&
                  roster.canManageLinkedMembers && onManagePerson ? (
                  <UiButton variant="text" label={t("people.manageMember")} onPress={() => {
                    if (latest.current === frame) onManagePerson(person);
                  }} />
                ) : null}
              </View>
            );
          })}
        </>
      ) : (
        <UiText style={styles.meta}>{t("tripForm.membersUnknown")}</UiText>
      )}
    </View>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    sheet: { flex: 1, backgroundColor: c.background },
    content: { padding: visual.space.page, gap: visual.space.heading },
    person: {
      minHeight: 56, flexDirection: "row", alignItems: "center", gap: visual.space.heading,
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.separator,
    },
    avatar: {
      height: 36, width: 36, borderRadius: visual.radius.pill,
      backgroundColor: c.surface, alignItems: "center", justifyContent: "center",
    },
    identity: { flex: 1 },
    initial: { ...visual.type.meta, color: c.textSecondary },
    name: { ...visual.type.row, color: c.textPrimary },
    meta: { ...visual.type.meta, color: c.textSecondary },
  });
