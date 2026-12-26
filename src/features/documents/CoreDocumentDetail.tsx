import { useCallback, useEffect, useRef, useState, useLayoutEffect } from "react";
import {
  ActionSheetIOS,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Stack, router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { UiTextInput } from "@/ui/forms";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { UiButton, UiText } from "@/ui/controls";
import { AppIcon } from "@/components/AppIcon";
import { SheetHeader } from "@/components/SheetHeader";
import { SheetActionOverlay } from "@/components/SheetActionOverlay";
import { t, formatUiDate } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import type { UiColors } from "@/ui/palette";
import { DocumentFileSummary } from "./DocumentFileSummary";
import { localItemImportOriginals } from "@/data/operations/localItemImportOriginals";
import {
  coreDocumentDisplayTitle,
  isNativeDocumentPreviewMedia,
  type DocumentListEntry,
} from "./documentListPresentation";

type Reader = Awaited<ReturnType<typeof localItemImportOriginals>>;
type Batch = Awaited<ReturnType<Reader["batches"]>>[number];
type Item = Awaited<ReturnType<Reader["relationships"]>>[number];
type Results = Awaited<ReturnType<Reader["batchResults"]>>;
const actionKey = {
  created: "documents.resultCreated",
  linked: "documents.resultLinked",
  updated: "documents.resultUpdated",
} as const;
const itemIcons = {
  P1: "calendar",
  P2: "airplane",
  P3: "bed.double",
  P4: "car",
  P5: "tram",
  P6: "mappin.and.ellipse",
} as const;
export function CoreDocumentDetail({
  entry,
  tripId,
  generation,
  isCurrent,
  batchJobId,
  batchId,
  informationInitially = false,
  informationOnly = false,
  claimInitialPreview,
  onInformationVerified,
  openInformation,
}: {
  entry: DocumentListEntry;
  tripId: string;
  generation: number;
  isCurrent(): boolean;
  batchJobId?: string;
  batchId?: string;
  informationInitially?: boolean;
  informationOnly?: boolean;
  claimInitialPreview?: () => boolean;
  onInformationVerified?(): (() => void) | undefined;
  openInformation?(): boolean;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles),
    colors = useUiTheme();
  const current = useRef(isCurrent);
  useLayoutEffect(() => {
    current.current = isCurrent;
  }, [isCurrent]);
  const [items, setItems] = useState<Item[]>([]),
    [batches, setBatches] = useState<Batch[]>([]);
  const [outcomes, setOutcomes] = useState<{ batch: Batch; result: Results | null }[]>(
    [],
  );
  const [actionsState, setActionsState] = useState<Awaited<ReturnType<Reader["documentActions"]>>>(null);
  const [acceptedTitle, setAcceptedTitle] = useState<string | undefined>(undefined);
  const [refresh, setRefresh] = useState(0);
  const [draftName, setDraftName] = useState<string | null>(null);
  const [renameBasis, setRenameBasis] = useState<NonNullable<typeof actionsState> | null>(null);
  const [actionError, setActionError] = useState(false);
  const [savingAction, setSavingAction] = useState(false);
  const saving = useRef(false);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(false),
    [batchError, setBatchError] = useState(false);
  const [upload, setUpload] = useState<(() => Promise<void>) | null>(null);
  const [uploadState, setUploadState] = useState<"idle" | "saving" | "queued" | "failed">("idle");
  const openingOriginal = useRef(false);
  const [managedCopy, setManagedCopy] = useState(false);
  const [available, setAvailable] = useState(entry.localAvailable),
    [opening, setOpening] = useState(false);
  const [originalError, setOriginalError] = useState(false),
    [restoreError, setRestoreError] = useState(false);
  useLayoutEffect(() => {
    if (!loading && !error) return onInformationVerified?.();
  }, [onInformationVerified, loading, error]);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      const valid = () => alive && current.current();
      setLoading(true);
      setError(false);
      setBatchError(false);
      setUpload(null);
      setUploadState("idle");
      setOutcomes([]);
      setActionsState(null);
      const stop = subscribeLedgerOperationalSyncCompletion((event) => {
        if (valid() && event.generation === generation && event.journeyIds.includes(tripId))
          setRefresh((value) => value + 1);
      });
      void (async () => {
        const reader = await localItemImportOriginals(tripId, undefined, generation);
        const doc = (await reader.metadata()).find((row) => row.id === entry.id);
        if (!doc) throw Error("DOCUMENT_ACCESS_CHANGED");
        if (valid()) setManagedCopy(doc.managedCopy);
        if (informationOnly) {
          if (valid()) setAvailable(doc.localAvailable);
          return;
        }
        if (!batchJobId) {
          const directItems = await reader.relationships(entry.id);
          if (!valid()) return;
          setAvailable(doc.localAvailable);
          setItems(directItems);
          setAcceptedTitle(doc.title);
          setLoading(false);
          if (doc.localAvailable && !entry.cloud && process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP === tripId) {
            const save = await reader.privateUpload(entry.id).catch(() => null);
            if (valid()) setUpload(() => save);
          }
          const actions = await reader.documentActions(entry.id).catch(() => null);
          if (valid()) setActionsState(actions);
        }
        const history = await reader.batches(entry.id).catch(() => {
          if (valid()) setBatchError(true);
          return [];
        });
        const selected = batchJobId
          ? history.filter((row) => row.jobId === batchJobId && row.batchId === batchId)
          : history;
        if (batchJobId && selected.length !== 1) throw Error("DOCUMENT_ACCESS_CHANGED");
        if (batchJobId) {
          const linked = new Map<string, Item>();
          for (const { id } of selected[0].documents)
            for (const item of await reader.relationships(id)) linked.set(item.id, item);
          if (!valid()) return;
          setAvailable(doc.localAvailable);
          setItems([...linked.values()]);
          setLoading(false);
        }
        if (!valid()) return;
        setBatches(selected);
        for (const batch of selected) {
          const result = await reader
            .batchResults(batch.jobId, batch.batchId)
            .catch(() => null);
          if (!valid()) return;
          setOutcomes((rows) => [...rows, { batch, result }]);
        }
      })()
        .catch(() => {
          if (valid()) setError(true);
        })
        .finally(() => {
          if (valid()) setLoading(false);
        });
      return () => {
        alive = false;
        stop();
      };
    // Reopen the accepted projection after the existing sync worker advances it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entry.id, entry.cloud, tripId, generation, batchJobId, batchId, informationOnly, refresh]),
  );
  const openDocument = (document: { id: string }, origin = "CORE") => {
    if (current.current())
      router.push({
        pathname: "/document-detail",
        params: { tripId, documentId: document.id, origin },
      });
  };
  const openItem = (id: string, family: string) => {
    if (current.current() && /^P[1-6]$/.test(family))
      router.push({
        pathname: `/p${family.slice(1)}-detail` as "/p1-detail",
        params: { tripId, itemId: id },
      });
  };
  const openOriginal = useCallback(async (locate = false, intent: "OPEN" | "PREVIEW" | "SHARE" = "OPEN") => {
    if (openingOriginal.current || !current.current()) return;
    openingOriginal.current = true;
    setOpening(true);
    setOriginalError(false);
    setRestoreError(false);
    let restoring = locate;
    try {
      const reader = await localItemImportOriginals(tripId, undefined, generation);
      if (locate) {
        const selected = await (
          await import("@/native/capturePicker")
        ).pickCaptureMaterial("files", () => current.current());
        if (!current.current() || !selected.length) return;
        if (selected.length !== 1) throw Error("IMPORT_ORIGINAL_MISMATCH");
        await reader.restoreOriginalFromUri(entry.id, selected[0].temporaryUri);
        if (!current.current()) return;
        claimInitialPreview?.();
        setAvailable(true);
        restoring = false;
      }
      const original = await reader.original(entry.id);
      if (!current.current()) return;
      if (!original) throw Error("IMPORT_ORIGINAL_UNAVAILABLE");
      const { isImportOriginalPreviewAvailable, previewImportOriginal, shareImportOriginal } =
        await import("@/native/importOriginalPreview");
      const { originalFilename, mediaType } = original.document;
      const fileName = mediaType === "text/plain" && (!originalFilename || originalFilename === mediaType)
        ? `${t("capture.ai.submittedText")}.txt`
        : originalFilename;
      const preview = intent === "PREVIEW" ||
        (intent === "OPEN" && isNativeDocumentPreviewMedia(mediaType) && isImportOriginalPreviewAvailable());
      const open = preview ? previewImportOriginal : shareImportOriginal;
      await open(original, () => current.current(), fileName ?? undefined);
      if (current.current() && entry.cloud?.owner) setRefresh((n) => n + 1);
    } catch {
      if (current.current()) {
        setOriginalError(true);
        setRestoreError(restoring);
      }
    } finally {
      openingOriginal.current = false;
      setOpening(false);
    }
  }, [claimInitialPreview, entry.cloud, entry.id, generation, tripId]);
  useEffect(() => {
    if ((!available && !entry.cloud) || !claimInitialPreview) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active && claimInitialPreview()) return openOriginal(false, "PREVIEW");
    });
    return () => { active = false; };
  }, [available, entry.cloud, claimInitialPreview, openOriginal]);
  const at = (date: string) =>
    formatUiDate(new Date(date), { dateStyle: "medium", timeStyle: "short" });
  const submittedText = t("capture.ai.submittedText");
  const renameStale = !!actionsState && !!renameBasis &&
    (actionsState.documentRevision !== renameBasis.documentRevision ||
      actionsState.accessRevision !== renameBasis.accessRevision);
  const displayTitle = coreDocumentDisplayTitle({ ...entry, title: acceptedTitle ?? entry.title }, submittedText);
  const initialRenameTitle = renameBasis
    ? coreDocumentDisplayTitle({ ...entry, title: renameBasis.title }, submittedText)
    : null;
  async function submitAction(itemId?: string) {
    if (saving.current || !current.current() || !actionsState) return;
    const relation = actionsState.links.find((link) => link.itemId === itemId);
    const basis = renameBasis;
    const title = draftName?.trim();
    if (itemId ? !relation : !title || !basis || renameStale || title === initialRenameTitle || actionsState.renamePending) return;
    saving.current = true;
    setSavingAction(true);
    setActionError(false);
    try {
      const reader = await localItemImportOriginals(tripId, undefined, generation);
      if (!current.current()) return;
      if (relation) await reader.unlinkDocumentItem(entry.id, relation.itemId, { ...actionsState, ...relation });
      else await reader.renameDocument(entry.id, basis!, title!);
      if (current.current()) {
        setRenameBasis(null);
        setDraftName(null);
        setRefresh((value) => value + 1);
      }
    } catch {
      if (current.current()) setActionError(true);
    } finally {
      saving.current = false;
      setSavingAction(false);
    }
  }
  const summary = <DocumentFileSummary entry={{ ...entry, title: displayTitle, localAvailable: available }} />;
  const itemSection = !error ? (
    <View style={styles.section}>
      <UiText style={styles.heading}>
        {t(batchJobId ? "documents.batchItems" : "documents.directItems")}
      </UiText>
      {loading ? (
        <UiText style={styles.meta}>{t("common.loading")}</UiText>
      ) : !items.length ? (
        <UiText style={styles.meta}>{t("documents.noDirectItems")}</UiText>
      ) : (
        items.map((item) => (
          <View key={item.id}>
          <Pressable
            accessibilityRole="button"
            disabled={!/^P[1-6]$/.test(item.family)}
            onPress={() => openItem(item.id, item.family)}
            style={styles.row}
          >
            <AppIcon
              name={itemIcons[item.family as keyof typeof itemIcons] ?? "doc"}
              size={22}
              color={colors.textSecondary}
            />
            <View style={styles.copy}>
              <UiText style={styles.title}>
                {item.title || t("documents.untitledItem")}
              </UiText>
              {item.date || item.time ? (
                <UiText style={styles.meta}>
                  {[
                    item.date && formatUiDate(new Date(`${item.date}T00:00:00Z`), {
                      dateStyle: "medium",
                      timeZone: "UTC",
                    }),
                    item.time,
                  ].filter(Boolean).join(" · ")}
                </UiText>
              ) : null}
              {item.place ? (
                <UiText style={styles.meta}>{item.place}</UiText>
              ) : null}
            </View>
            <AppIcon name="chevron.right" size={14} color={colors.textSecondary} />
          </Pressable>
          {actionsState?.links.some((link) => link.itemId === item.id) ? (
            <UiButton
              variant="text"
              disabled={savingAction}
              label={t("documents.unlinkItem")}
              onPress={() => {
                if (!current.current()) return;
                Alert.alert(t("documents.unlinkItem"), t("documents.unlinkItemHelp"), [
                  { text: t("common.cancel"), style: "cancel" },
                  { text: t("documents.unlinkItem"), onPress: () => void submitAction(item.id) },
                ]);
              }}
            />
          ) : null}
          </View>
        ))
      )}
    </View>
  ) : null;
  const actions = (
    <DocumentActions
      available={(available || !!entry.cloud) && entry.canOpenOriginal !== false}
      informationInitially={informationInitially}
      informationOnly={informationOnly}
      openInformation={openInformation}
      opening={opening}
      onOpenOriginal={() => void openOriginal()}
      onShareCopy={() => void openOriginal(false, "SHARE")}
      onRename={actionsState && !actionsState.renamePending ? () => {
        setActionError(false);
        setRenameBasis(actionsState);
        setDraftName(coreDocumentDisplayTitle({ ...entry, title: actionsState.title }, submittedText));
      } : undefined}
      isCurrent={() => current.current()}
    >
      {summary}
      {informationOnly && originalError ? (
        <UiText style={styles.meta} accessibilityRole="alert">{t("documents.originalOpenFailed")}</UiText>
      ) : null}
    </DocumentActions>
  );
  if (informationOnly) return error ? (
    <UiText accessibilityRole="alert" style={styles.title}>{t("documents.denied")}</UiText>
  ) : actions;
  return (
    <View style={styles.body}>
      {actions}
      {draftName !== null && isCurrent() ? (
        <SheetActionOverlay
          title={t("documents.renameTitle")}
          busy={savingAction}
          onClose={() => setDraftName(null)}
          action={{
            label: t("ui.save"),
            onPress: () => void submitAction(),
            disabled: savingAction || !actionsState || renameStale || !draftName.trim() || draftName.trim() === initialRenameTitle,
          }}
        >
          <UiTextInput accessibilityLabel={t("documents.documentName")} value={draftName}
            editable={!savingAction} maxLength={200} onChangeText={setDraftName} />
          {renameStale || actionError ? <UiText accessibilityRole="alert">
            {t(renameStale ? "documents.renameStale" : "documents.changeFailed")}
          </UiText> : null}
        </SheetActionOverlay>
      ) : null}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {!batchJobId ? (
          summary
        ) : (
          <UiText style={styles.meta}>{t("documents.batchExplanation")}</UiText>
        )}
        {error ? (
          <UiText accessibilityRole="alert" style={styles.title}>
            {t("documents.denied")}
          </UiText>
        ) : null}
        {batchError ? (
          <UiText style={styles.meta}>{t("documents.batchUnavailable")}</UiText>
        ) : null}
        {actionsState && (actionsState.renamePending || actionsState.unlinkPending) ? <UiText style={styles.meta}>{t("tripCreate.itemPending")}</UiText> : null}
        {actionError && draftName === null ? <UiText accessibilityRole="alert">{t("documents.changeFailed")}</UiText> : null}
        {!batchJobId ? itemSection : null}
        {batches.length ? (
          <View style={styles.section}>
            <UiText style={styles.heading}>{t("documents.sameImportResults")}</UiText>
            <UiText style={styles.meta}>{t("documents.resultsExplanation")}</UiText>
            {batches.map((batch) => {
              const result = outcomes.find(
                (row) => row.batch.jobId === batch.jobId,
              )?.result;
              return (
                <View key={batch.jobId} style={styles.section}>
                  <UiText style={styles.meta}>{at(batch.createdAt)}</UiText>
                  {result === undefined ? (
                    <UiText style={styles.meta}>{t("common.loading")}</UiText>
                  ) : !result || result.state !== "REVIEW_READY" ? (
                    <UiText style={styles.meta}>
                      {t("documents.resultsUnavailable")}
                    </UiText>
                  ) : !result.items.length ? (
                    <UiText style={styles.meta}>
                      {t("documents.noVerifiedResults")}
                    </UiText>
                  ) : (
                    result.items.map((row) => (
                      <View key={row.itemId} style={styles.row}>
                        <AppIcon
                          name={itemIcons[row.family as keyof typeof itemIcons] ?? "doc"}
                          size={20}
                          color={colors.textSecondary}
                        />
                        <View style={styles.copy}>
                          <UiText style={styles.title}>{row.title}</UiText>
                          <UiText style={styles.meta}>
                            {t(
                              row.state === "complete" && row.action
                                ? actionKey[row.action]
                                : "documents.resultPending",
                            )}
                          </UiText>
                        </View>
                        <UiButton
                          variant="text"
                          label={t("documents.openItem")}
                          disabled={row.state !== "complete"}
                          onPress={() => openItem(row.itemId, row.family)}
                        />
                      </View>
                    ))
                  )}
                  {!batchJobId ? (
                    <UiButton
                      variant="text"
                      label={t("documents.viewBatch", { date: at(batch.createdAt) })}
                      onPress={() => {
                        if (current.current())
                          router.push({
                            pathname: "/document-detail",
                            params: {
                              tripId,
                              documentId: entry.id,
                              origin: "CORE",
                              jobId: batch.jobId,
                              batchId: batch.batchId,
                            },
                          });
                      }}
                    />
                  ) : (
                    <>
                      {batch.documents.map((doc) => (
                        <UiButton
                          key={doc.id}
                          variant="text"
                          label={coreDocumentDisplayTitle(doc, submittedText)}
                          onPress={() => openDocument(doc)}
                        />
                      ))}
                      {batch.otherOriginals.map((doc) => (
                        <UiButton
                          key={doc.captureId}
                          variant="text"
                          label={doc.originalFilename ?? t("capture.ai.submittedText")}
                          onPress={() => openDocument({ id: doc.captureId }, "CAPTURE")}
                        />
                      ))}
                      <UiButton
                        variant="text"
                        label={t("documents.openActivity")}
                        onPress={() => {
                          if (current.current())
                            router.push({
                              pathname: "/import-plans",
                              params: { tripId, jobId: batch.jobId },
                            });
                        }}
                      />
                    </>
                  )}
                </View>
              );
            })}
          </View>
        ) : null}
        {batchJobId ? itemSection : null}
        {!batchJobId && !error && entry.canOpenOriginal !== false ? (
          <View style={styles.section}>
            <UiButton
              label={t(
                available ? "importDocuments.openOriginal" : entry.cloud ? "documents.downloadOriginal" : "documents.locateOriginal",
              )}
              disabled={opening}
              onPress={() => void openOriginal(!available && !entry.cloud)}
            />
            {managedCopy && entry.cloud?.owner ? (
              <UiButton
                label={t("documents.releaseCopy")}
                disabled={opening}
                onPress={() => {
                  if (!current.current() || openingOriginal.current) return;
                  openingOriginal.current = true;
                  setOpening(true);
                  void localItemImportOriginals(tripId, undefined, generation)
                    .then((reader) => reader.releaseCopy(entry.id))
                    .then(() => {
                      if (!current.current()) return;
                      setManagedCopy(false);
                      setAvailable(false);
                      setRefresh((n) => n + 1);
                    })
                    .catch(() => { if (current.current()) setActionError(true); })
                    .finally(() => {
                      openingOriginal.current = false;
                      if (current.current()) setOpening(false);
                    });
                }}
              />
            ) : null}
            {upload && available && !entry.cloud ? (
              <UiButton
                label={t(uploadState === "queued" ? "documents.uploadQueued" :
                  uploadState === "failed" ? "documents.uploadRetry" : "documents.uploadPrivate")}
                disabled={uploadState === "saving" || uploadState === "queued"}
                onPress={() => {
                  if (!current.current()) return;
                  setUploadState("saving");
                  void upload().then(
                    () => { if (current.current()) setUploadState("queued"); },
                    () => { if (current.current()) setUploadState("failed"); },
                  );
                }}
              />
            ) : null}
            {!available && !entry.cloud ? (
              <UiText style={styles.meta}>
                {t("documents.originalMissingHelp", { name: displayTitle })}
              </UiText>
            ) : null}
            {originalError ? (
              <UiText style={styles.meta} accessibilityRole="alert">
                {t(
                  restoreError
                    ? "documents.originalMismatch"
                    : "documents.originalOpenFailed",
                )}
              </UiText>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

export function DocumentActions({
  available,
  informationInitially = false,
  informationOnly = false,
  openInformation,
  opening = false,
  onOpenOriginal,
  onShareCopy,
  onRename,
  isCurrent,
  children,
}: {
  available: boolean;
  informationInitially?: boolean;
  informationOnly?: boolean;
  openInformation?(): boolean;
  opening?: boolean;
  onOpenOriginal(): void;
  onShareCopy(): void;
  onRename?(): void;
  isCurrent(): boolean;
  children: import("react").ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const [information, setInformation] = useState(informationInitially),
    [menu, setMenu] = useState(false);
  const confirmCopy = () => {
    if (!available || opening || !isCurrent()) return;
    Alert.alert(t("documents.export"), t("documents.shareCopyHelp"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("documents.confirmShareCopy"),
        onPress: () => {
          if (isCurrent()) onShareCopy();
        },
      },
    ]);
  };
  const showMenu = () => {
    if (!isCurrent()) return;
    if (Platform.OS !== "ios") {
      if (onRename || !openInformation?.()) setMenu(true);
      return;
    }
    const actions = [
      { label: t("documents.fileInfo"), run: () => { if (!openInformation?.()) setInformation(true); } },
      ...(available ? [{ label: t("documents.export"), run: confirmCopy }] : []),
      ...(onRename ? [{ label: t("documents.renameTitle"), run: onRename }] : []),
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      { options: [...actions.map(({ label }) => label), t("common.cancel")], cancelButtonIndex: actions.length },
      (index) => { if (isCurrent()) actions[index]?.run(); },
    );
  };
  if (informationOnly) return (
    <View style={styles.content}>
      {children}
      {available ? (
        <UiButton label={t("importDocuments.openOriginal")} disabled={opening} onPress={() => { if (isCurrent()) onOpenOriginal(); }} />
      ) : null}
    </View>
  );
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="ellipsis"
          accessibilityLabel={t("documents.more")}
          onPress={showMenu}
        />
      </Stack.Toolbar>
      <Modal
        visible={(information || menu) && isCurrent()}
        presentationStyle="pageSheet"
        animationType="slide"
        onRequestClose={() => {
          setInformation(false);
          setMenu(false);
        }}
      >
        <SafeAreaView edges={["bottom"]} style={styles.body}>
          <SheetHeader
            category="action"
            title={t("documents.fileInfo")}
            onLeft={() => {
              setInformation(false);
              setMenu(false);
            }}
          />
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
          >
            {children}
            {menu ? (
              <UiButton
                label={t("documents.export")}
                disabled={!available || opening}
                onPress={() => {
                  setMenu(false);
                  confirmCopy();
                }}
              />
            ) : null}
            {menu && onRename ? <UiButton label={t("documents.renameTitle")} onPress={() => { setMenu(false); onRename(); }} /> : null}
            {!menu && available ? (
              <UiButton label={t("importDocuments.openOriginal")} disabled={opening} onPress={() => { if (isCurrent()) onOpenOriginal(); }} />
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    content: {
      padding: visual.space.page,
      gap: visual.space.section,
      paddingBottom: visual.space.section,
    },
    copy: { flex: 1, gap: 4 },
    section: { gap: visual.space.card },
    title: { ...visual.type.row, color: colors.textPrimary },
    heading: { ...visual.type.section, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    row: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.card,
      paddingVertical: visual.space.row,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.separator,
    },
  });
