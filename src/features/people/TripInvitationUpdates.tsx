import { useCallback, useEffect, useRef, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { captureAccountScope, assertAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import { readDirectedAccountJoinIndex, readTripInvitationReviewIndex } from "@/data/repositories/tripInvitationReviewIndex";
import { UiButton, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { useTripInvitations } from "./useTripInvitations";
import { TripInvitationsNotice } from "./TripInvitationsNotice";
import { replaceTripInvitationReviews, tripInvitationReviewVersion } from "./tripInvitationReviewProjection";
import type { UpdatesFilter } from "@/domain/updates/updatesInbox";

type RequestRow = {
  tripId: string;
  requestId: string;
  tripName?: string;
  travelerName?: string;
  status: "UNKNOWN" | "PENDING_REVIEW" | "AWAITING_CONSENT" | "LINKED" | "REJECTED" | "EXPIRED";
  actionable: boolean;
  recoverInviteId?: string;
  joinedAt?: string;
};

const statusText = {
  UNKNOWN: "people.joinRequestUpdate.unknown",
  PENDING_REVIEW: "people.claimResolution.pendingReview",
  AWAITING_CONSENT: "people.joinRequestUpdate.awaitingConsent",
  LINKED: "people.joinRequestUpdate.processed",
  REJECTED: "people.joinRequestUpdate.rejected",
  EXPIRED: "people.joinRequestUpdate.expired",
} as const;

export function TripInvitationUpdates({ filter, generation, refreshKey, onVisible }: {
  filter: UpdatesFilter;
  generation: number;
  refreshKey: number;
  onVisible(count: number): void;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const remembered = useRef<readonly RequestRow[]>([]);
  const [rows, setRows] = useState<readonly RequestRow[]>([]);
  const [displayed, setDisplayed] = useState<{ tripId: string | null; refreshKey: number } | null>(null);
  const tripId = filter.currentTripId;
  useFocusEffect(useCallback(() => {
    let live = true;
    let request = 0;
    const load = async () => {
      const ticket = ++request;
      const current = () => live && ticket === request && generation === getAccountGeneration();
      const scope = await captureAccountScope(requireAdoptedUserId);
      if (scope.generation !== generation || !current()) return;
      const ports = await readNativeDirectedInvitePorts();
      const [selected, recipientHistory] = await Promise.all([
        ports.selection.read(scope).catch(() => null),
        tripId ? [] : ports.attempts.readRecipientHistoryTrips(scope).catch(() => []),
      ]);
      const known = await readLocalTripDiscoveryRepository()
        .then((local) => local.readMerged())
        .then((result) => result.trips)
        .catch(() => []);
      const names = new Map(known.map((row) => [row.id, row.name]));
      const trips = tripId ? [tripId] : [...new Set([
        ...known.filter((row) => row.remoteListed).map((row) => row.id),
        ...(selected ? [selected.tripId] : []),
        ...recipientHistory,
      ])];
      const result: RequestRow[] = [];
      const reviews: { context: typeof scope & { tripId: string }; version: number; rows: { requestId: string; expiresAt: number }[] }[] = [];
      async function readTrip(id: string) {
        const context = { ...scope, tripId: id };
        const review = { context, version: tripInvitationReviewVersion(context), rows: [] as { requestId: string; expiresAt: number }[] };
        reviews.push(review);
        const ids = new Set(remembered.current.filter((row) => row.tripId === id).map((row) => row.requestId));
        const [history, original] = await Promise.all([
          ports.attempts.readResolutionHistory(context).catch(() => []),
          ports.attempts.readResolution(context).catch(() => null),
        ]);
        for (const requestId of history) ids.add(requestId);
        if (original?.receipt) ids.add(original.original.requestId);
        const unresolved = original && !original.receipt &&
          !(original.rejection && original.rejectionSource === "INITIAL_EXECUTION") ? original.original : null;
        const [index, joins] = await Promise.all([
          readTripInvitationReviewIndex(ports.resolutionReader, context, current, unresolved?.requestId),
          readDirectedAccountJoinIndex(ports.resolutionReader, context, current),
        ]);
        const found: RequestRow[] = joins
          .sort((a, b) => Date.parse(b.joinedAt) - Date.parse(a.joinedAt)).map(joined => ({
          tripId: id, requestId: joined.requestId, tripName: names.get(id),
          travelerName: joined.travelerName, joinedAt: joined.joinedAt,
          status: "LINKED", actionable: false,
        }));
        for (const row of found) ids.delete(row.requestId);
        if (unresolved) {
          ids.delete(unresolved.requestId);
          found.push({
            tripId: id, requestId: unresolved.requestId,
            tripName: names.get(id),
            status: "UNKNOWN", actionable: true,
            ...(unresolved.kind === "SUBMIT_PENDING_CLAIM" ? { recoverInviteId: unresolved.inviteId } : {}),
          });
        }
        if (!index) return found;
        review.rows = index.reviews;
        for (const requestId of index.requests.keys()) ids.add(requestId);
        for (const requestId of ids) {
          if (!current()) return [];
          const view = index.requests.get(requestId) ??
            await ports.resolutionReader.readView(context, requestId).catch(() => null);
          if (!view) continue;
          found.push({
            tripId: id, requestId,
            tripName: names.get(id),
            travelerName: view.proposalPreview?.displayName,
            status: view.snapshot.state,
            actionable: view.canConsent || view.eligibleActions.length > 0,
          });
        }
        return found;
      }
      for (let index = 0; index < trips.length; index += 4) {
        if (!current()) return;
        const entries = await Promise.all(trips.slice(index, index + 4).map(readTrip));
        result.push(...entries.flat());
      }
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      if (current()) {
        for (const review of reviews)
          void replaceTripInvitationReviews(review.context, review.version, review.rows, current).catch(() => {});
        const prior = new Map(remembered.current.map((row) => [row.requestId, row]));
        for (const row of result) prior.set(row.requestId, row);
        remembered.current = [...prior.values()];
        setRows(result);
        setDisplayed({ tripId, refreshKey });
      }
    };
    const refresh = () => {
      const ticket = request + 1;
      void load().catch(() => {
        if (live && ticket === request && generation === getAccountGeneration()) setRows([]);
      });
    };
    refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => { live = false; listener.remove(); };
  }, [generation, tripId, refreshKey]));

  const query = filter.query.trim().toLocaleLowerCase();
  const matches = (label: string) => !query || label.toLocaleLowerCase().includes(query);
  const notification = t("people.directedInvite.tripInvitations");
  const showNotice = matches(notification) && filter.category !== "ACTIVITY" && !filter.unreadOnly;
  const incoming = useTripInvitations(false);
  const invitations = incoming?.pending.filter((row) => !tripId || row.tripId === tripId) ?? [];
  const continuation = incoming?.continuation;
  const count = invitations.length + (continuation && (!tripId || continuation.tripId === tripId) &&
    !invitations.some(row => row.tripId === continuation.tripId && row.inviteId === continuation.inviteId) ? 1 : 0);
  const requestTitle = t("people.joinRequestUpdate.title");
  const visible = displayed?.tripId === tripId && displayed.refreshKey === refreshKey ? rows.filter((row) =>
    matches([row.joinedAt ? t("people.joinRequestUpdate.joined", { name: row.travelerName ?? "" }) : requestTitle,
      row.tripName, row.travelerName, t(statusText[row.status])].filter(Boolean).join(" · ")) &&
    (filter.category !== "NEEDS_ATTENTION" || row.actionable) &&
    !filter.unreadOnly &&
    (filter.category !== "ACTIVITY" || !row.actionable)
  ) : [];
  useEffect(() => {
    onVisible((showNotice ? count : 0) + visible.length);
    return () => onVisible(0);
  }, [showNotice, count, visible.length, onVisible]);
  return (
    <>
      {showNotice ? <TripInvitationsNotice tripId={tripId ?? undefined} /> : null}
      {visible.map((row) => {
        const open = () => {
          if (generation !== getAccountGeneration()) return;
          if (row.joinedAt) {
            router.push({ pathname: "/trip-home", params: { tripId: row.tripId, view: "home" } });
          } else if (row.recoverInviteId) {
            router.push({ pathname: "/trip-invitations/request", params: { tripId: row.tripId, inviteId: row.recoverInviteId } });
          } else {
            router.push({ pathname: "/trip-invitations/resolve", params: { tripId: row.tripId, requestId: row.requestId } });
          }
        };
        const review = row.status === "PENDING_REVIEW" && row.actionable;
        const content = <>
          <AppIcon name={row.joinedAt ? "checkmark.circle" : "envelope"} size={18} color={colors.accent} />
          {row.joinedAt ? <View style={styles.copy}>
            <UiText style={styles.title}>{t("people.joinRequestUpdate.joined", { name: row.travelerName ?? "" })}</UiText>
            {row.tripName ? <UiText style={styles.secondary}>{row.tripName}</UiText> : null}
            <UiText style={styles.secondary}>{formatUiDate(new Date(row.joinedAt), { dateStyle: "medium", timeStyle: "short" })}</UiText>
          </View> : <View style={styles.copy}>
            <UiText style={row.tripName ? styles.secondary : styles.title}>{requestTitle}</UiText>
            {row.tripName ? <UiText style={styles.title} numberOfLines={2}>{row.tripName}</UiText> : null}
            {row.travelerName ? <UiText style={styles.secondary} numberOfLines={2}>{row.travelerName}</UiText> : null}
            {!review ? <UiText style={row.actionable ? styles.attention : styles.status}>{t(statusText[row.status])}</UiText> : null}
          </View>}
        </>;
        return review ? (
          <View key={row.requestId} style={styles.reviewCard}>
            <View style={styles.cardRow}>{content}</View>
            <UiButton label={t("people.joinRequestUpdate.review")} variant="secondary" onPress={open} />
          </View>
        ) : (
          <Pressable key={row.requestId} accessibilityRole="button" style={[styles.reviewCard, styles.cardRow]} onPress={open}>
            {content}
            <AppIcon name="chevron.right" size={14} color={colors.textSecondary} />
          </Pressable>
        );
      })}
    </>
  );
}


const createStyles = (colors: UiColors) => StyleSheet.create({
  cardRow: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  reviewCard: {
    gap: visual.space.heading,
    padding: visual.space.card,
    backgroundColor: colors.surface,
    borderRadius: visual.radius.card,
  },
  copy: { flex: 1, gap: 3 },
  title: { color: colors.textPrimary, ...visual.type.row },
  secondary: { color: colors.textSecondary, ...visual.type.meta },
  status: { color: colors.textSecondary, ...visual.type.action },
  attention: { color: colors.accent, ...visual.type.action },
});
