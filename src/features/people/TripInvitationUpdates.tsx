import { useCallback, useEffect, useRef, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { AppState } from "react-native";
import { captureAccountScope, assertAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import { UiFormRow } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useTripInvitations } from "./useTripInvitations";
import { TripInvitationsNotice } from "./TripInvitationsNotice";
import { publishTripInvitationReviews, tripInvitationReviewVersion } from "./tripInvitationReviewProjection";
import type { UpdatesFilter } from "@/domain/updates/updatesInbox";

type RequestRow = {
  tripId: string;
  requestId: string;
  label: string;
  status: "UNKNOWN" | "PENDING_REVIEW" | "AWAITING_CONSENT" | "LINKED" | "REJECTED" | "EXPIRED";
  actionable: boolean;
  recoverInviteId?: string;
};

const statusText = {
  UNKNOWN: "people.claimResolution.unknown",
  PENDING_REVIEW: "people.claimResolution.pendingReview",
  AWAITING_CONSENT: "people.claimResolution.awaitingConsent",
  LINKED: "people.claimResolution.processed",
  REJECTED: "people.claimResolution.rejected",
  EXPIRED: "people.claimResolution.expired",
} as const;

export function TripInvitationUpdates({ filter, generation, refreshKey, onVisible }: {
  filter: UpdatesFilter;
  generation: number;
  refreshKey: number;
  onVisible(count: number): void;
}) {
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
        let after: string | null = null;
        let complete = true;
        const indexed = new Set<string>();
        do {
          if (!current()) return [];
          const page: Awaited<ReturnType<typeof ports.resolutionReader.pending>> | null =
            await ports.resolutionReader.pending(context, after).catch(() => null);
          if (!page) complete = false;
          for (const row of page?.entries ?? []) {
            ids.add(row.requestId);
            indexed.add(row.requestId);
          }
          const next: string | null = page?.nextRequestId ?? null;
          if (next && after && next <= after) { complete = false; break; }
          after = next;
        } while (after);
        const found: RequestRow[] = [];
        const unresolved = original && !original.receipt &&
          !(original.rejection && original.rejectionSource === "INITIAL_EXECUTION") ? original.original : null;
        if (unresolved) {
          ids.delete(unresolved.requestId);
          found.push({
            tripId: id, requestId: unresolved.requestId,
            label: names.get(id) || "",
            status: "UNKNOWN", actionable: true,
            ...(unresolved.kind === "SUBMIT_PENDING_CLAIM" ? { recoverInviteId: unresolved.inviteId } : {}),
          });
        }
        for (const requestId of ids) {
          if (!current()) return [];
          const view = await ports.resolutionReader.readView(context, requestId).catch(() => null);
          if (!view) {
            if (indexed.has(requestId)) complete = false;
            continue;
          }
          if (indexed.has(requestId) && view.accountId === context.accountId && view.tripId === context.tripId &&
              view.requestId === requestId && view.snapshot.state === "PENDING_REVIEW" && view.eligibleActions.length) {
            const expiresAt = Date.parse(view.snapshot.expiresAt);
            if (expiresAt > Date.now()) review.rows.push({ requestId, expiresAt });
          }
          found.push({
            tripId: id, requestId,
            label: [names.get(id), view.proposalPreview?.displayName].filter(Boolean).join(" · "),
            status: view.snapshot.state,
            actionable: view.canConsent || view.eligibleActions.length > 0,
          });
        }
        if (!complete) review.rows = [];
        return found;
      }
      for (let index = 0; index < trips.length; index += 4) {
        if (!current()) return;
        const entries = await Promise.all(trips.slice(index, index + 4).map(readTrip));
        result.push(...entries.flat());
      }
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      if (current()) {
        for (const review of reviews) publishTripInvitationReviews(review.context, review.version, review.rows);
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
  const count = incoming?.pending.filter((row) => !tripId || row.tripId === tripId).length ?? 0;
  const visible = displayed?.tripId === tripId && displayed.refreshKey === refreshKey ? rows.filter((row) =>
    matches(row.label || t("people.claimResolution.title")) &&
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
      {visible.map((row) => (
        <UiFormRow key={row.requestId} label={row.label || t("people.claimResolution.title")}
          value={t(statusText[row.status])}
          onPress={() => {
            if (generation !== getAccountGeneration()) return;
            if (row.recoverInviteId) {
              router.push({ pathname: "/trip-invitations/request", params: { tripId: row.tripId, inviteId: row.recoverInviteId } });
            } else {
              router.push({ pathname: "/trip-invitations/resolve", params: { tripId: row.tripId, requestId: row.requestId } });
            }
          }}
        />
      ))}
    </>
  );
}
