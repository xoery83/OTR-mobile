import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { isFocusedExpenseLedgerReadDenied } from "@/data/sync/ledgerReportingCoordinator";
import { categoryLabel } from "@/ui/domainLabels";
import { useLedgerActiveSync } from "@/hooks/useLedgerActiveSync";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { UiFormRow } from "@/ui/forms";
import {
  observeLedgerExpenseTripItems,
  type selectExpenseTripItems,
} from "@/data/operations/ledgerExpenseTripItems";
import { MoneyText } from "./MoneyText";
import {
  refreshLedgerFxSnapshotCache,
  kickLedgerOperationalSync,
} from "@/data/operations/kickLedgerSync";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";

import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { getDefaultLedgerExpenseRepository } from "@/data/repositories/defaultLedgerExpenseRepository";
import { getDefaultLedgerReadRepository } from "@/data/repositories/defaultLedgerReadRepository";
import { getDefaultLedgerReceiptRepository } from "@/data/repositories/defaultLedgerReceiptRepository";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import { getDefaultLedgerReviewRepository } from "@/data/repositories/defaultLedgerReviewRepository";
import type { LedgerExpense } from "@/data/repositories/ledgerExpenseRepository";
import type { ExpenseOperationResult } from "@/data/api/ledgerMutationContracts";
import { getDefaultLedgerSettlementRepository } from "@/data/repositories/defaultLedgerSettlementRepository";

import { resolveReceiptAssetUri } from "@/data/operations/openReceiptAsset";
import type { ReceiptAsset } from "@/data/repositories/ledgerReceiptRepository";
import { MAX_EXPENSE_ATTACHMENTS } from "@/domain/ledger/attachments";

import { AppIcon } from "@/components/AppIcon";
import { visual as cv } from "@/ui/visual";
import { canManageLedgerExpense } from "@/data/repositories/ledgerExpenseEditAccess";
import { previewSavedLedgerReceiptPdf } from "@/native/receiptDraftPreview";
import { ExpenseAttachmentRow } from "./ExpenseAttachmentRow";
import { ExpenseAttachmentViewer, type AttachmentImage } from "./ExpenseAttachmentViewer";
import { ExpenseSettlementTag } from "./ExpenseSettlementTag";
import { shouldShowGroupSettlement } from "./expenseDraft";
import { expenseSharingMemberLabel, expenseSharingSummary } from "./expenseEntryPresentation";

import { useOpenExpenseDateConfirmation } from "./ConfirmExpenseDateScreen";
import { ExpenseFxDetails } from "./ExpenseFxDetails";
import type { DisplayEstimate } from "./displayEstimate";
import { formatLedgerDate } from "./format";
import { loadDisplayEstimates } from "./loadDisplayEstimates";

export function LedgerExpenseDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  return <LedgerExpenseDetailBody key={JSON.stringify([id, generation])} id={id} generation={generation} />;
}

function LedgerExpenseDetailBody({ id, generation }: { id: string; generation: number }) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const navigation = useNavigation();
  const largeText = useWindowDimensions().fontScale > 2;
  const [expense, setExpense] = useState<LedgerExpense | null>(null);
  const [deniedTripId, setDeniedTripId] = useState<string | null>(null);
  const linkedTripId = expense?.id === id && !expense.deletedAt &&
    expense.status !== "DELETED" ? expense.journeyId : null;
  const linkedServerId = linkedTripId ? expense?.serverId : null;
  const [linkedItems, setLinkedItems] = useState<{
    tripId: string;
    serverId: string;
    items: ReturnType<typeof selectExpenseTripItems>;
    resolve: ReturnType<typeof observeLedgerExpenseTripItems>["resolve"];
  } | null>(null);
  useFocusEffect(
    useCallback(() => {
      setLinkedItems(null);
      if (!linkedTripId || !linkedServerId) return;
      const reader = observeLedgerExpenseTripItems(
        id,
        linkedTripId,
        generation,
        (items) => setLinkedItems(items.length
          ? { tripId: linkedTripId, serverId: linkedServerId, items, resolve: reader.resolve }
          : null),
        linkedServerId,
      );
      return reader.dispose;
    }, [id, linkedTripId, linkedServerId, generation]),
  );
  const openExpenseDate = useOpenExpenseDateConfirmation(expense?.journeyId, id);
  const [syncResult, setSyncResult] = useState<ExpenseOperationResult | null>(null);
  const [blockingResult, setBlockingResult] = useState<ExpenseOperationResult | null>(
    null,
  );
  const [retryingSync, setRetryingSync] = useState(false);
  const [syncActionMessage, setSyncActionMessage] = useState<string | null>(null);
  const [rosterNames, setRosterNames] = useState(() => new Map<string, string>());
  const [receipts, setReceipts] = useState<ReceiptAsset[]>([]);
  const [attachmentMessage, setAttachmentMessage] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<DisplayEstimate | null>(null);
  const [hasOpenConflict, setHasOpenConflict] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [accessRefresh, setAccessRefresh] = useState(0);
  const accessReadRevision = useRef(0);
  const refreshFocusedDetail = useRef<((result: "read" | "changed" | "denied") => void) | null>(null);
  const [sharingExpanded, setSharingExpanded] = useState(false);
  const [actorId, setActorId] = useState<string | null>(null);
  const [previewImages, setPreviewImages] = useState<AttachmentImage[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const closeReceiptPdf = useRef<(() => void) | undefined>(undefined);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [reviewFlagCount, setReviewFlagCount] = useState(0);
  const [raisingReview, setRaisingReview] = useState(false);
  const [fxAccess, setFxAccess] = useState({
    currency: "",
    scale: 2,
    canChange: false,
    canAttach: false,
    locked: true,
  });
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let observedJourneyId: string | null = null;
      const current = () => active && generation === getAccountGeneration();
      const stop = subscribeLedgerOperationalSyncCompletion((event) => {
        if (!current() || event.generation !== generation || !event.discoveryChanged ||
            !observedJourneyId || !event.journeyIds.includes(observedJourneyId)) return;
        active = false;
        setExpense(null);
        setRosterNames(new Map());
        setPreviewImages([]);
        setPreviewId(null);
        setLoading(true);
        setAccessRefresh(++accessReadRevision.current);
      });
      const unavailable = [null, false, new Map<string, string>(), [] as ReceiptAsset[], null, 0, null] as const;
      let installedExpense: LedgerExpense | null = null;
      const clearExpense = () => {
        installedExpense = null;
        closeReceiptPdf.current?.();
        closeReceiptPdf.current = undefined;
        setExpense(null);
        setRosterNames(new Map());
        setPreviewImages([]);
        setPreviewId(null);
      };
      let detailRead = 0;
      const load = (relatedDataMayHaveChanged = true) => {
        const version = ++detailRead;
        const canInstall = () => current() && detailRead === version;
        if (id) {
          void getDefaultLedgerExpenseRepository()
            .then((repository) => repository.getVisibleExpense(id))
            .then(async (nextExpense) => {
              if (!nextExpense || !canInstall()) return unavailable;
              observedJourneyId = nextExpense.journeyId;
              if (isFocusedExpenseLedgerReadDenied(nextExpense.journeyId)) {
                setDeniedTripId(nextExpense.journeyId);
                return unavailable;
              }
              if (!relatedDataMayHaveChanged && installedExpense &&
                  nextExpense.id === installedExpense.id &&
                  nextExpense.revision === installedExpense.revision &&
                  nextExpense.serverRevision === installedExpense.serverRevision &&
                  nextExpense.updatedAt === installedExpense.updatedAt &&
                  nextExpense.status === installedExpense.status &&
                  nextExpense.syncStatus === installedExpense.syncStatus) return null;
              const [
                nextHasOpenConflict,
                members,
                receipts,
                journeys,
                settlement,
                findings,
              ] = await Promise.all([
                getDefaultLedgerReportingRepository().then((repository) =>
                  repository.hasOpenConflict(id),
                ),
                getDefaultLedgerReadRepository().then((repository) =>
                  repository.listMembers(nextExpense.journeyId),
                ),
                getDefaultLedgerReceiptRepository().then((repository) =>
                  repository.listReceipts(nextExpense.journeyId),
                ),
                getDefaultLedgerReportingRepository().then((repository) =>
                  repository.listJourneys(),
                ),
                getDefaultLedgerSettlementRepository().then((repository) =>
                  repository.isExpenseFinalized(
                    nextExpense.journeyId,
                    nextExpense.id,
                    nextExpense.serverId,
                  ),
                ),
                getDefaultLedgerReviewRepository().then((repository) =>
                  repository.list(nextExpense.journeyId),
                ),
              ]);
              const journey = journeys.find(
                (item) => item.journeyId === nextExpense.journeyId,
              );
              const currency =
                journey?.settlementCurrency ??
                nextExpense.valuation?.settlement.currency ??
                "";
              const scale =
                journey?.settlementScale ?? nextExpense.valuation?.settlement.scale ?? 2;
              const estimates = currency
                ? await loadDisplayEstimates(nextExpense.journeyId, currency, scale, [
                    nextExpense,
                  ])
                : new Map();
              if (!canInstall()) return unavailable;
              const reports = await getDefaultLedgerReportingRepository();
              const actor = await reports.getActorContext(nextExpense.journeyId);
              if (!actor || !canInstall()) return unavailable;
              return [
                nextExpense,
                nextHasOpenConflict,
                new Map(members.map((member) => [member.id, member.displayName])),
                receipts.filter(
                  (receipt) =>
                    receipt.expenseId === nextExpense.id ||
                    receipt.expenseId === nextExpense.serverId,
                ),
                estimates.get(nextExpense.id) ?? null,
                findings.filter(
                  (finding) =>
                    finding.origin === "HUMAN" &&
                    finding.lifecycle === "ACTIVE" &&
                    (finding.expenseId === nextExpense.id ||
                      finding.expenseId === nextExpense.serverId),
                ).length,
                {
                  actorId: actor?.memberId ?? null,
                  currency,
                  scale,
                  canChange: canManageLedgerExpense(actor, nextExpense.creatorMemberId, settlement),
                  canAttach: actor?.role === "owner" || actor?.role === "group_member",
                  locked: settlement,
                },
              ] as const;
            })
            .then(
              (snapshot) => {
                if (!canInstall() || !snapshot) return;
                const [
                  nextExpense,
                  nextHasOpenConflict,
                  nextRosterNames,
                  nextReceipts,
                  nextEstimate,
                  nextReviewFlagCount,
                  access,
                ] = snapshot;
                if (!nextExpense || isFocusedExpenseLedgerReadDenied(nextExpense.journeyId)) {
                  clearExpense();
                  if (nextExpense) setDeniedTripId(nextExpense.journeyId);
                } else {
                  installedExpense = nextExpense;
                  setExpense(nextExpense);
                  setRosterNames(nextRosterNames);
                  setDeniedTripId(null);
                }
                setHasOpenConflict(nextHasOpenConflict);
                setReceipts(nextReceipts);
                setEstimate(nextEstimate);
                setReviewFlagCount(nextReviewFlagCount);
                if (access) {
                  setFxAccess(access);
                  setActorId(access.actorId);
                }
              },
            )
            .catch(() => {
              if (canInstall()) setLoadError(true);
            })
            .finally(() => {
              if (canInstall()) setLoading(false);
            });
        }
      };
      refreshFocusedDetail.current = (result) => {
        if (!current()) return;
        if (result === "denied") {
          detailRead += 1;
          accessReadRevision.current += 1;
          clearExpense();
          setDeniedTripId(observedJourneyId);
          setLoadError(false);
          setLoading(false);
          return;
        }
        load(result === "changed");
      };
      if (accessRefresh > 0) setLoadError(false);
      load();
      return () => {
        active = false;
        stop();
        refreshFocusedDetail.current = null;
        setDeniedTripId(null);
        accessReadRevision.current += 1;
        clearExpense();
        setLoading(true);
        setLoadError(false);
      };
    }, [accessRefresh, generation, id]),
  );
  const refreshDetail = useCallback((_journeyId: string, changed: boolean) =>
    refreshFocusedDetail.current?.(changed ? "changed" : "read"), []);
  const hideDetail = useCallback(() => refreshFocusedDetail.current?.("denied"), []);
  useLedgerActiveSync(linkedTripId ?? deniedTripId, refreshDetail, "EXPENSE_DETAIL", hideDetail);
  useEffect(() => {
    if (
      !expense ||
      !fxAccess.currency ||
      expense.valuation ||
      expense.original.currency === fxAccess.currency
    )
      return;
    let active = true;
    void refreshLedgerFxSnapshotCache()
      .then(() =>
        loadDisplayEstimates(expense.journeyId, fxAccess.currency, fxAccess.scale, [
          expense,
        ]),
      )
      .then((estimates) => {
        if (active) setEstimate(estimates.get(expense.id) ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [expense, fxAccess.currency, fxAccess.scale]);
  const watchedExpenseId = expense?.id;
  const watchedSyncStatus = expense?.syncStatus;
  useEffect(() => {
    if (!watchedExpenseId || watchedSyncStatus === "SYNCED") return;
    let active = true;
    const revision = accessReadRevision.current;
    const current = () => active && generation === getAccountGeneration() &&
      revision === accessReadRevision.current;
    const refresh = () => {
      void getDefaultLedgerExpenseRepository()
        .then(async (repository) => {
          if (!current()) return;
          const updated = await repository.getVisibleExpense(watchedExpenseId);
          if (!current()) return;
          if (!updated) {
            setExpense(null);
            setPreviewImages([]);
            setPreviewId(null);
            return;
          }
          const result = await repository.getLatestOperationResult(watchedExpenseId);
          const blocker = result?.blockingOperationId
            ? await repository.getOperationResult(result.blockingOperationId)
            : null;
          if (current()) {
            setExpense(updated);
            setSyncResult(result);
            setBlockingResult(blocker);
          }
        })
        .catch(() => undefined);
    };
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [generation, watchedExpenseId, watchedSyncStatus]);
  if (loading)
    return (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel={t("expense.loading")} />
      </View>
    );
  if (!expense)
    return (
      <View style={styles.center}>
        <Text style={styles.meta}>
          {loadError ? t("expense.loadFailed") : t("expense.unavailable")}
        </Text>
      </View>
    );
  const needsConflictDecision = hasOpenConflict || expense.syncStatus === "CONFLICT";
  const isDeleted = expense.status === "DELETED" || Boolean(expense.deletedAt);
  const valuation = expense.valuation;
  const participantNames = new Map(
    expense.participants.map((item) => [item.memberId, item.displayNameSnapshot]),
  );
  const excluded = expense.status !== "ACCEPTED" || needsConflictDecision || !valuation;
  const warning = needsConflictDecision
    ? {
        title: t("expense.reviewChanges"),
        detail: t("expense.needsDecision"),
      }
    : expense.status === "RATE_REQUIRED" && expense.economicDate === null
      ? {
          title: t("expense.dateRequired"),
          detail: t("expense.confirmDate"),
        }
      : expense.status !== "RATE_REQUIRED" && expense.status !== "ACCEPTED"
        ? {
            title: t("expense.notIncluded"),
            detail: t("expense.notAccepted"),
          }
        : null;
  const raiseConcern = async (note: string) => {
    if (raisingReview) return;
    if (!expense.serverRevision) {
      setReviewMessage(t("expense.saveBeforeReview"));
      return;
    }
    setRaisingReview(true);
    try {
      await (
        await getDefaultLedgerReviewRepository()
      ).raise(expense.journeyId, {
        targetType: "EXPENSE",
        expenseId: expense.serverId ?? expense.id,
        targetMemberId: null,
        personalPaymentId: null,
        settlementId: null,
        sourceRevision: expense.serverRevision,
        note,
        targetTitle: expense.title,
      });
      setReviewMessage(t("expense.addedToReview"));
      setReviewFlagCount((count) => count + 1);
      kickLedgerOperationalSync();
    } catch (error) {
      setReviewMessage(
        error instanceof Error ? error.message : t("expense.reviewFailed"),
      );
    } finally {
      setRaisingReview(false);
    }
  };
  const promptForConcern = () =>
    Alert.prompt(
      t("expense.somethingWrong"),
      t("expense.optionalNote"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("expense.addToReview"),
          onPress: (note?: string) => void raiseConcern(note ?? ""),
        },
      ],
      "plain-text",
    );
  const canEdit = fxAccess.canChange && expense.status !== "DELETED";
  const sharing = expenseSharingSummary(
    {
      payerId: expense.payerMemberId,
      participantIds: expense.participants.map((item) => item.memberId),
      splitMode: expense.splits[0]?.method ?? "EQUAL_PERSON",
      settlementParticipation: expense.settlementParticipation,
    },
    expense.participants.map((item) => ({
      id: item.memberId,
      displayName: item.displayNameSnapshot,
      householdId: item.householdIdSnapshot,
      shareUnits: null,
    })),
    actorId ?? "",
    rosterNames,
  );
  const previewAttachment = async (receipt: ReceiptAsset) => {
    const revision = accessReadRevision.current;
    const current = () => generation === getAccountGeneration() &&
      revision === accessReadRevision.current;
    try {
      if (!current()) return;
      const uri = await resolveReceiptAssetUri(receipt);
      if (!current()) return;
      const reports = await getDefaultLedgerReportingRepository();
      if (!(await reports.getActorContext(expense.journeyId)) || !current()) return;
      if (receipt.mimeType === "application/pdf") {
        closeReceiptPdf.current?.();
        closeReceiptPdf.current = previewSavedLedgerReceiptPdf(
          uri,
          expense.journeyId,
          generation,
          receipt.originalFilename?.trim() || t("ui.receiptAttachment"),
        );
      } else {
        setReceipts((current) =>
          current.map((item) =>
            item.id === receipt.id ? { ...item, localUri: uri } : item,
          ),
        );
        setPreviewImages(
          receipts
            .filter((item) => item.mimeType.startsWith("image/"))
            .map((item) => ({
              id: item.id,
              localUri: item.id === receipt.id ? uri : (item.localUri ?? ""),
            })),
        );
        setPreviewId(receipt.id);
      }
    } catch (error) {
      if (!current()) return;
      setAttachmentMessage(
        error instanceof Error ? error.message : t("expense.attachmentFailed"),
      );
    }
  };
  return (
    <>
      <Stack.Screen
        options={{
          headerTitle: t("common.expense"),
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          accessibilityLabel={t("expense.edit")}
          hidden={!canEdit}
          icon="square.and.pencil"
          onPress={() =>
            router.push({
              pathname: "/expenses/new",
              params: { expenseId: expense.id, journeyId: expense.journeyId },
            })
          }
        />
      </Stack.Toolbar>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <Text accessibilityRole="header" style={styles.title}>
          {expense.title}
        </Text>
        <Text style={styles.meta}>
          {categoryLabel(expense.category)} ·{" "}
          {formatLedgerDate(expense.economicDate ?? expense.occurredAt)}
        </Text>
        {reviewFlagCount ? (
          <Text accessibilityLiveRegion="polite" style={styles.reviewFlag}>
            {t("expense.flagged")}
            {reviewFlagCount > 1
              ? t("expense.openFindings", { count: reviewFlagCount })
              : ""}
          </Text>
        ) : null}
        {fxAccess.locked ? (
          <Text style={styles.meta}>{t("expense.historical")}</Text>
        ) : null}
        {expense.syncStatus !== "SYNCED" && syncResult ? (
          <Text accessibilityLiveRegion="polite" style={styles.syncNotice}>
            {syncResult.state === "TERMINAL_FAILURE" ||
            syncResult.state === "CONFLICT_REQUIRES_ACTION"
              ? t("expense.needsAttention")
              : t("expense.savedWaiting")}
            {blockingResult?.error?.code
              ? t("expense.earlierChange", {
                  code: blockingResult.error.code,
                  message: blockingResult.error.message,
                })
              : syncResult.error?.code
                ? ` · ${syncResult.error.code}`
                : null}
          </Text>
        ) : null}
        {syncResult?.state === "TERMINAL_FAILURE" &&
        blockingResult?.error?.code === "INVALID_PAYLOAD" &&
        syncResult.blockingOperationId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: retryingSync }}
            disabled={retryingSync}
            onPress={() => {
              setRetryingSync(true);
              void getDefaultLedgerExpenseRepository()
                .then((repository) =>
                  repository.retryFailedPredecessor(
                    expense.id,
                    syncResult.blockingOperationId!,
                  ),
                )
                .then((queued) => {
                  setSyncActionMessage(
                    queued ? t("expense.retrying") : t("expense.cannotRetry"),
                  );
                  if (queued) kickLedgerOperationalSync();
                })
                .catch(() => setSyncActionMessage(t("expense.retryFailed")))
                .finally(() => setRetryingSync(false));
            }}
            style={styles.reviewAction}
          >
            <Text style={styles.actionText}>{t("expense.retryEarlier")}</Text>
          </Pressable>
        ) : null}
        {syncActionMessage ? <Text style={styles.meta}>{syncActionMessage}</Text> : null}
        {excluded && warning ? (
          <Pressable
            accessibilityRole={
              needsConflictDecision
                ? "button"
                : fxAccess.canChange &&
                    expense.status === "RATE_REQUIRED" &&
                    expense.economicDate === null
                  ? "button"
                  : undefined
            }
            onPress={
              needsConflictDecision
                ? () =>
                    router.push({
                      pathname: "/expenses/conflict/[id]",
                      params: { id: expense.id },
                    } as never)
                : fxAccess.canChange &&
                    expense.status === "RATE_REQUIRED" &&
                    expense.economicDate === null
                  ? () => openExpenseDate(expense.id)
                  : undefined
            }
            style={styles.warning}
          >
            <Text style={styles.warningTitle}>{warning.title}</Text>
            <Text style={styles.meta}>{warning.detail}</Text>
            {needsConflictDecision ? (
              <Text style={styles.meta}>{t("expense.reviewChangesLink")}</Text>
            ) : null}
          </Pressable>
        ) : null}
        <Section label={t("expense.amount")}>
          <View style={[styles.amountRow, largeText && styles.stack]}>
            <View style={styles.amountColumn}>
              <MoneyText
                style={styles.value}
                variant="headline"
                minor={expense.original.minor}
                currency={expense.original.currency}
                scale={expense.original.scale}
              />
              {fxAccess.currency && expense.original.currency !== fxAccess.currency ? (
                <Text style={styles.meta}>{t("expense.original")}</Text>
              ) : null}
            </View>
            {fxAccess.currency && expense.original.currency !== fxAccess.currency ? (
              <ExpenseFxDetails
                key={expense.id}
                expense={expense}
                generation={generation}
                currency={fxAccess.currency}
                scale={fxAccess.scale}
                canChange={canEdit && !needsConflictDecision}
                locked={fxAccess.locked}
                estimate={needsConflictDecision || fxAccess.locked ? null : estimate}
                blocked={needsConflictDecision}
                onChanged={setExpense}
              />
            ) : null}
          </View>
        </Section>
        <View style={styles.section}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("expense.sharing")}
            accessibilityState={{ expanded: sharingExpanded }}
            onPress={() => setSharingExpanded((value) => !value)}
            style={styles.sharingControl}
          >
            <View style={styles.sharingHeading}>
              <Text style={styles.label}>{t("expense.sharing")}</Text>
              {!isDeleted && shouldShowGroupSettlement(
                expense.participants.map((item) => item.memberId),
                expense.payerMemberId,
              ) ? (
                <ExpenseSettlementTag value={expense.settlementParticipation} />
              ) : null}
            </View>
            <View style={styles.sharingSummary}>
              <Text style={styles.splitName}>{sharing.join(" · ")}</Text>
              <AppIcon
                color={colors.textSecondary}
                name={sharingExpanded ? "chevron.up" : "chevron.down"}
                size={14}
              />
            </View>
          </Pressable>
          {sharingExpanded ? (
            <View style={styles.sharingExpanded}>
              {expense.splits.map((split) => (
                <View
                  key={split.memberId}
                  style={[styles.split, largeText && styles.stack]}
                >
                  <Text style={styles.splitName}>
                    {expenseSharingMemberLabel(
                      split.memberId,
                      actorId ?? "",
                      participantNames.get(split.memberId),
                      rosterNames.get(split.memberId),
                    )}
                  </Text>
                  <MoneyText
                    style={styles.splitAmount}
                    variant="standard"
                    minor={split.originalMinor}
                    currency={expense.original.currency}
                    scale={expense.original.scale}
                  />
                </View>
              ))}
            </View>
          ) : null}
        </View>
        {linkedItems && linkedItems.tripId === linkedTripId &&
        linkedItems.serverId === linkedServerId ? (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.label}>
              {t("expense.linkedTripItems")}
            </Text>
            {linkedItems.items.map((item) => (
              <UiFormRow
                key={item.id}
                label={item.title}
                value=""
                onPress={() => {
                  void linkedItems.resolve(item.id).then((current) => {
                    if (!current || !navigation.isFocused() || generation !== getAccountGeneration()) return;
                    router.push({
                      pathname: `/${current.family.toLowerCase()}-detail` as "/p1-detail",
                      params: { tripId: linkedItems.tripId, itemId: current.id },
                    });
                  }).catch(() => undefined);
                }}
              />
            ))}
          </View>
        ) : null}
        <View style={styles.section}>
          {expense.description?.trim() ? (
            <View style={styles.notes}>
              <Text style={styles.label}>{t("expense.notes")}</Text>
              <Text style={styles.splitName}>{expense.description}</Text>
            </View>
          ) : null}
          <View style={styles.sharingHeading}>
            <Text style={styles.label}>
              {t("expense.attachments", { count: receipts.length })}
            </Text>
            {expense.status !== "DELETED" &&
            !fxAccess.locked &&
            fxAccess.canAttach &&
            receipts.length < MAX_EXPENSE_ATTACHMENTS ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("expense.addAttachment")}
                style={styles.headerAction}
                onPress={() =>
                  router.push({
                    pathname: "/expenses/receipt",
                    params: { expenseId: expense.id, journeyId: expense.journeyId },
                  })
                }
              >
                <AppIcon color={colors.accent} name="plus" size={20} />
              </Pressable>
            ) : null}
          </View>
          {receipts.map((receipt, index) => (
            <View key={receipt.id}>
              <ExpenseAttachmentRow
                attachment={receipt}
                position={index + 1}
                onPreview={() => void previewAttachment(receipt)}
              />
            </View>
          ))}
          {attachmentMessage ? (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {attachmentMessage}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: raisingReview }}
          disabled={raisingReview}
          onPress={promptForConcern}
          style={styles.reviewAction}
        >
          <Text style={styles.actionText}>
            {raisingReview
              ? t("expense.addingReview")
              : t("expense.somethingWrongQuestion")}
          </Text>
          <Text style={styles.meta}>{t("expense.flagLink")}</Text>
        </Pressable>
        {reviewMessage ? (
          <Text accessibilityLiveRegion="polite" style={styles.meta}>
            {reviewMessage}
          </Text>
        ) : null}
      </ScrollView>
      <ExpenseAttachmentViewer
        images={previewImages}
        selectedId={previewId}
        onSelect={(id) => {
          const receipt = receipts.find((item) => item.id === id);
          if (receipt) void previewAttachment(receipt);
        }}
        onClose={() => setPreviewId(null)}
      />
    </>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.section}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    center: { alignItems: "center", flex: 1, justifyContent: "center", padding: 24 },
    content: {
      backgroundColor: colors.background,
      gap: 14,
      padding: 16,
      paddingBottom: 40,
    },
    title: { color: colors.textPrimary, fontSize: 28, fontWeight: "800" },
    meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
    actionText: { color: colors.accent, fontSize: 14, fontWeight: "700" },
    reviewAction: { minHeight: 44, gap: 3, paddingVertical: 10 },
    headerAction: {
      minWidth: 44,
      minHeight: 44,
      justifyContent: "center",
      alignItems: "center",
    },
    amountRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      gap: 16,
    },
    amountColumn: { flexShrink: 1, gap: 4 },
    sharingControl: { gap: 8, minHeight: 44 },
    sharingSummary: { alignItems: "flex-end", flexDirection: "row", gap: 6 },
    sharingExpanded: {
      backgroundColor: colors.expandedSurface,
      borderTopColor: colors.separator,
      borderTopWidth: StyleSheet.hairlineWidth,
      marginHorizontal: -14,
      paddingHorizontal: 14,
    },
    sharingHeading: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    notes: { gap: 6 },
    reviewFlag: {
      alignSelf: "flex-start",
      backgroundColor: colors.warningSurface,
      borderRadius: 12,
      color: colors.warning,
      fontSize: 12,
      fontWeight: "700",
      overflow: "hidden",
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    syncNotice: { color: colors.warning, fontSize: 12, lineHeight: 18 },
    warning: {
      backgroundColor: colors.warningSurface,
      borderRadius: 10,
      gap: 4,
      padding: 13,
    },
    warningTitle: { color: colors.warning, fontWeight: "700" },
    section: {
      backgroundColor: colors.surface,
      borderRadius: cv.radius.card,
      gap: 8,
      padding: 14,
    },
    label: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
    value: {
      color: colors.textPrimary,
      fontSize: 23,
      lineHeight: 44,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    split: {
      alignItems: "center",
      borderTopColor: colors.separator,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 44,
    },
    splitName: { color: colors.textPrimary, fontSize: 15, fontWeight: "600" },
    splitAmount: { color: colors.textPrimary, fontSize: 14 },
    error: { color: colors.destructive, fontSize: 13 },
    stack: { alignItems: "flex-start", flexDirection: "column", paddingVertical: 8 },
  });
