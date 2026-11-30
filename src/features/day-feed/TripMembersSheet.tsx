import { Modal, ScrollView, StyleSheet, View } from "react-native";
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
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { assertAccountRequestContext, captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import {
  hostedTripMembersEnabled,
  tripMembersInvocations,
  type TripMembersProps,
} from "./hostedTripMembers";
import { AddTravelerSheet } from "@/features/people/AddTravelerSheet";

export function TripMembersSheet(props: TripMembersProps) {
  const generation = getAccountGeneration();
  const tripId = props.tripId;
  const [inviteScope, setInviteScope] = useState<{ tripId: string; generation: number } | null>(null);
  const checkInvites = props.visible && !!props.onInvitePerson &&
    props.members?.state === "AVAILABLE" && props.members.people.some(person => !person.isCurrentActor);
  useEffect(() => {
    setInviteScope(null);
    if (!checkInvites || !tripId) return;
    let current = true;
    void (async () => {
      const scope = await captureAccountRequestContext(tripId, requireAdoptedUserId);
      if (!current || scope.generation !== generation) return;
      const { reader } = await readNativeDirectedInvitePorts();
      const response = await reader.recipients(scope);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      if (current && response.tripId === tripId && response.accountId === scope.accountId)
        setInviteScope({ tripId, generation });
    })().catch(() => undefined);
    return () => { current = false; };
  }, [checkInvites, generation, tripId]);
  if (!props.visible) return null;
  const qualified = checkInvites && inviteScope?.tripId === tripId && inviteScope?.generation === generation;
  const entry = {
    ...props,
    memberManagement: Boolean(props.onInvitePerson),
    onInvitePerson: qualified ? props.onInvitePerson : undefined,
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
}: Pick<TripMembersProps, "members" | "onInvitePerson"> & {
  onManagePerson?(person: { personId: string; displayName: string }): void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const roster = members?.state === "AVAILABLE" ? members : null;
  const frame = { roster, onInvitePerson };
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
            const name = person.displayName.trim() || t("ui.you");
            const pending = person.localState === "LOCAL_PENDING";
            const canInvite = !person.isCurrentActor && !pending &&
              person.connection === "NOT_CONNECTED" && Boolean(onInvitePerson);
            return (
              <View key={person.personId} style={styles.person}>
                <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  {person.displayName.trim() ? (
                    <UiText style={styles.initial}>{Array.from(name)[0]?.toLocaleUpperCase()}</UiText>
                  ) : <AppIcon name="person.fill" size={16} color={colors.textSecondary} />}
                </View>
                <View style={styles.identity}>
                  <UiText style={styles.name}>{name}</UiText>
                  {person.isCurrentActor && person.displayName.trim() ? (
                    <UiText style={styles.meta}>{t("ui.you")}</UiText>
                  ) : null}
                  {!person.isCurrentActor && (pending || person.connection) ? (
                    <UiText style={styles.meta}>{t(pending ? "tripMembers.waitingToSync" :
                      person.connection === "CONNECTED" ? "tripMembers.connected" : "tripMembers.notConnected")}</UiText>
                  ) : null}
                </View>
                {!person.isCurrentActor && onInvitePerson && (pending || canInvite) ? (
                  <UiButton variant="text" label={t("tripMembers.invite")} disabled={!canInvite}
                    onPress={() => {
                      if (latest.current === frame && canInvite) onInvitePerson(person.personId);
                    }} />
                ) : null}
                {!person.isCurrentActor && !pending && !canInvite && onManagePerson ? (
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
