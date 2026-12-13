import { useEffect, useState, useSyncExternalStore } from "react";
import { ScrollView, View, StyleSheet } from "react-native";
import {
  requireAdoptedUserId,
  readNativeDirectedInvitePorts,
} from "@/data/auth/authRepository";
import {
  captureAccountRequestContext,
  assertAccountRequestContext,
} from "@/data/auth/accountRequestContext";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { createDirectedInviteController } from "./directedInviteControllers";
import { DirectedInviteScreen } from "./DirectedInviteScreens";
import { TargetedMemberLinkCard } from "./TargetedMemberLinkCard";
import { AccountBoundInviteLink } from "./AccountBoundInviteLink";
import { PersonAvatar, PersonStatus } from "./PersonRow";
import { UiTextInput } from "@/ui/forms";
import type { TargetedInvitePresentation } from "./targetedInvitePresentation";
import { readTripPreparationSetupRepository } from "@/data/repositories/tripPreparationSetupRepository";
import { readLocalTripRepository } from "@/data/auth/localTripAccess";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

import { createTargetedMemberLinkRepository } from "@/data/repositories/targetedMemberLinkRepository";

const searchHistory =
  createTargetedMemberLinkRepository(requireAdoptedUserId).searchHistory;
type Controller = ReturnType<typeof createDirectedInviteController>;
// The authorized recipient Reader, not the route or roster label, qualifies each invitation.
export function DirectedInviteFlow(params: {
  tripId?: string;
  personId?: string;
  presentation?: TargetedInvitePresentation;
}) {
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
    getAccountGeneration,
  );
  const tripId =
    typeof params.tripId === "string" && coreUuid.safeParse(params.tripId).success
      ? params.tripId
      : null;
  const personId =
    typeof params.personId === "string" && coreUuid.safeParse(params.personId).success
      ? params.personId
      : null;
  const key = JSON.stringify([tripId, personId, generation]);
  const [entry, setEntry] = useState<{ key: string; controller: Controller } | null>(
    null,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const styles = useThemedStyles(createStyles);
  const [localPresentation, setLocalPresentation] =
    useState<TargetedInvitePresentation>();
  const candidate = params.presentation ?? localPresentation;
  const presentation =
    candidate?.context.generation === generation &&
    candidate.context.tripId === tripId &&
    candidate.person.personId === personId
      ? candidate
      : undefined;
  useEffect(() => {
    if (presentation || !tripId || !personId) return;
    let current = true;
    void (async () => {
      const [setup, localTrip] = await Promise.all([
        (await readTripPreparationSetupRepository()).read(tripId),
        readLocalTripRepository()
          .then((repo) => repo.getTrip(tripId))
          .catch(() => null),
      ]);
      if (
        !current ||
        setup.context.generation !== generation ||
        generation !== getAccountGeneration() ||
        setup.context.tripId !== tripId ||
        setup.members.state !== "AVAILABLE" ||
        !setup.members.canManageTravelers
      )
        return;
      const person = setup.members.people.find(
        (row) =>
          row.personId === personId &&
          row.connection === "NOT_CONNECTED" &&
          !row.localState &&
          !row.isCurrentActor,
      );
      if (person)
        setLocalPresentation({
          context: setup.context,
          person,
          tripName: localTrip?.name,
        });
    })().catch(() => {});
    return () => {
      current = false;
    };
  }, [generation, personId, presentation, tripId]);
  const defaultQuery = presentation?.person.displayName.trim() ?? "";
  const [search, setSearch] = useState<string | null>(null);
  const controller = entry?.key === key ? entry.controller : undefined;
  const query = search ?? defaultQuery;
  const [retrySearch, setRetrySearch] = useState(0);
  const searchScope = controller?.context ?? presentation?.context;
  const searchAccountId = searchScope?.accountId;
  const [history, setHistory] = useState<{
    key: string;
    matches?: ReadonlyMap<string, number>;
  }>();
  const searchKey = JSON.stringify([
    generation,
    searchAccountId,
    tripId,
    personId,
    query.trim(),
    retrySearch,
  ]);
  useEffect(() => {
    const term = query.trim();
    if (!searchAccountId || !tripId || !term || term.length > 120) return;
    let current = true;
    const timer = setTimeout(() => {
      void searchHistory({ accountId: searchAccountId, tripId, generation }, term)
        .then((rows) => {
          if (current && generation === getAccountGeneration())
            setHistory({
              key: searchKey,
              matches: new Map(rows.map((row) => [row.accountId, row.rank])),
            });
        })
        .catch(() => {
          if (current && generation === getAccountGeneration())
            setHistory({ key: searchKey });
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [generation, query, searchAccountId, searchKey, tripId]);

  const result = history?.key === searchKey ? history : undefined;
  const isSearching = Boolean(
    query.trim() && query.trim().length <= 120 && searchAccountId && !result,
  );
  const searchFailed = Boolean(result && !result.matches);
  const issuedInviteId = useSyncExternalStore(
    controller?.subscribe ?? ignoreUpdates,
    () => controller?.getSnapshot().outcome?.inviteId,
  );
  useEffect(() => {
    if (!tripId || !personId) return;
    let alive = true;
    let controller: Controller | undefined;
    void (async () => {
      try {
        const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
        if (!alive || context.generation !== generation) return;
        const p = await readNativeDirectedInvitePorts();
        const ports = p;
        await assertAccountRequestContext(context, requireAdoptedUserId);
        if (!alive || getAccountGeneration() !== generation) return;
        controller = createDirectedInviteController(context, personId, ports);
        setEntry({ key, controller });
        void controller.load();
      } catch {
        if (alive && getAccountGeneration() === generation) setFailure(key);
      }
    })();
    return () => {
      alive = false;
      controller?.dispose();
    };
  }, [tripId, personId, generation, key]);
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.screen}
      contentContainerStyle={styles.content}
    >
      {presentation ? (
        <UiSection>
          <View style={styles.identity}>
            <PersonAvatar name={presentation.person.displayName} hidden />
            <View style={styles.grow}>
              <UiText style={styles.heading}>
                {presentation.person.displayName || t("common.traveller")}
              </UiText>
              {presentation.tripName ? (
                <UiText style={styles.meta}>{presentation.tripName}</UiText>
              ) : null}
              <PersonStatus person={presentation.person} />
            </View>
          </View>
        </UiSection>
      ) : null}
      {tripId && personId ? (
        <TargetedMemberLinkCard
          key={`${key}:targeted`}
          context={controller?.context ?? presentation?.context}
          personId={personId}
        />
      ) : null}
      {tripId && personId ? (
        <AccountBoundInviteLink
          key={`${key}:account-bound`}
          context={controller?.context ?? presentation?.context}
          personId={personId}
          issuedInviteId={issuedInviteId}
        />
      ) : null}
      <UiSection>
        <UiText accessibilityRole="header" style={styles.heading}>
          {t("people.targetedInvite.searchTitle")}
        </UiText>
        <UiTextInput
          variant="search"
          value={query}
          placeholder={t("people.targetedInvite.searchPlaceholder")}
          accessibilityLabel={t("people.targetedInvite.searchPlaceholder")}
          autoCorrect={false}
          maxLength={120}
          onChangeText={(value) => {
            controller?.clearSelection();
            setSearch(value);
          }}
        />
        {searchFailed ? (
          <>
            <UiText accessibilityLiveRegion="polite" style={styles.meta}>
              {t("people.targetedInvite.searchUnavailable")}
            </UiText>
            <UiButton
              variant="text"
              size="compact"
              label={t("people.joinTrip.retry")}
              onPress={() => setRetrySearch((value) => value + 1)}
            />
          </>
        ) : null}
        {controller ? (
          <DirectedInviteScreen
            controller={controller}
            query={query}
            aliases={result?.matches}
            suppressEmpty={isSearching || searchFailed}
            copy={{
              unnamed: t("people.directedInvite.unnamed"),
              send: t("people.directedInvite.send"),
              check: t("people.directedInvite.check"),
              busy: t("people.directedInvite.busy"),
              unknown: t("people.directedInvite.unknown"),
              pending: t("people.directedInvite.pending"),
              unavailable: t("people.directedInvite.unavailable"),
              empty: t("people.targetedInvite.noMatch"),
              loading: t("people.directedInvite.loading"),
              reload: t("people.directedInvite.reload"),
            }}
          />
        ) : !tripId || !personId || query.trim() ? (
          <UiText style={styles.meta}>
            {t(
              !tripId || !personId || failure === key
                ? "people.claimResolution.unavailable"
                : "people.claimResolution.loading",
            )}
          </UiText>
        ) : null}
        {isSearching && controller?.getSnapshot().phase === "READY" ? (
          <UiText accessibilityLiveRegion="polite" style={styles.meta}>
            {t("people.directedInvite.loading")}
          </UiText>
        ) : null}
      </UiSection>
    </ScrollView>
  );
}
const ignoreUpdates = () => () => {};

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { padding: visual.space.page, gap: visual.space.card },
    identity: { flexDirection: "row", alignItems: "center", gap: visual.space.card },
    grow: { flex: 1, minWidth: 0 },
    heading: { ...visual.type.section, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
  });
