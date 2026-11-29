import { useCallback, useRef, useState, useLayoutEffect } from "react";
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
import { t, formatUiDate, formatUiNumber } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import type { UiColors } from "@/ui/palette";
import { localItemImportOriginals } from "@/data/operations/localItemImportOriginals";
import {
  coreDocumentDisplayTitle,
  documentFormat,
  documentFormatLabel,
  documentSourceLabel as sourceKeys,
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
const formatIcons = {
  PDF: "doc.richtext",
  IMAGE: "photo",
  TEXT: "text.alignleft",
  FILE: "doc",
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
  informationMenu = false,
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
  informationMenu?: boolean;
  onInformationVerified?(): (() => void) | undefined;
  openInformation?(menu: boolean): boolean;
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
  const [available, setAvailable] = useState(entry.localAvailable),
    [opening, setOpening] = useState(false);
  const [originalError, setOriginalError] = useState(false),
    [restoreError, setRestoreError] = useState(false);
  const [text, setText] = useState<string | null>(null);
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
    }, [entry.id, tripId, generation, batchJobId, batchId, informationOnly, refresh]),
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
  async function openOriginal(locate = false, exporting = false) {
    if (opening || !current.current()) return;
    setOpening(true);
    setOriginalError(false);
    setRestoreError(false);
    setText(null);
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
        setAvailable(true);
        restoring = false;
      }
      const original = await reader.original(entry.id);
      if (!current.current()) return;
      if (!original) throw Error("IMPORT_ORIGINAL_UNAVAILABLE");
      const native = await import("@/native/importOriginalPreview");
      if (exporting) {
        const { originalFilename, mediaType } = original.document;
        const fileName = mediaType === "text/plain" &&
          (!originalFilename || originalFilename === mediaType)
          ? `${t("capture.ai.submittedText")}.txt`
          : originalFilename;
        await native.shareImportOriginal(original, () => current.current(), fileName);
      }
      else if (original.document.mediaType === "text/plain")
        setText(new TextDecoder("utf-8", { fatal: true }).decode(original.bytes));
      else await native.previewImportOriginal(original, () => current.current());
    } catch {
      if (current.current()) {
        setOriginalError(true);
        setRestoreError(restoring);
      }
    } finally {
      if (current.current()) setOpening(false);
    }
  }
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
  const summary = (
    <View style={styles.summary}>
      <View style={styles.identity}>
        <AppIcon
          name={formatIcons[documentFormat(entry)]}
          size={30}
          color={colors.textSecondary}
        />
        <View style={styles.copy}>
          <UiText style={styles.title}>{displayTitle}</UiText>
          <UiText style={styles.meta}>
            {t(documentFormatLabel[documentFormat(entry)])}
            {entry.byteCount
              ? ` · ${t("documents.byteSize", { count: formatUiNumber(entry.byteCount) })}`
              : ""}
          </UiText>
        </View>
      </View>
      {entry.source ? (
        <UiText style={styles.meta}>
          {t("documents.sourceMetadata", { source: t(sourceKeys[entry.source]) })}
        </UiText>
      ) : null}
      {entry.acquiredAt ? (
        <UiText style={styles.meta}>
          {t("documents.acquiredAt", { date: at(entry.acquiredAt) })}
        </UiText>
      ) : null}
      {entry.recordedAt ? (
        <UiText style={styles.meta}>
          {t("documents.recordedAt", { date: at(entry.recordedAt) })}
        </UiText>
      ) : null}
      <UiText style={styles.meta}>
        {t(
          entry.visibility === "GROUP"
            ? "documents.sharedTrip"
            : entry.visibility === "SELECTED_PERSONS"
              ? "documents.sharedPeople"
              : "importDocuments.private",
        )}
      </UiText>
      <UiText style={styles.meta}>
        {t(available ? "documents.originalLocal" : "documents.originalUnavailable")}
      </UiText>
      <UiText style={styles.meta}>{t("documents.localOnly")}</UiText>
    </View>
  );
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
      available={available && entry.canOpenOriginal !== false}
      informationInitially={informationInitially}
      informationOnly={informationOnly}
      informationMenu={informationMenu}
      openInformation={openInformation}
      onExport={() => void openOriginal(false, true)}
      onRename={actionsState && !actionsState.renamePending ? () => {
        setActionError(false);
        setRenameBasis(actionsState);
        setDraftName(coreDocumentDisplayTitle({ ...entry, title: actionsState.title }, submittedText));
      } : undefined}
      isCurrent={() => current.current()}
    >
      {summary}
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
                available ? "importDocuments.openOriginal" : "documents.locateOriginal",
              )}
              disabled={opening}
              onPress={() => void openOriginal(!available)}
            />
            {!available ? (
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
            {text !== null ? (
              <UiText selectable style={styles.title}>
                {text}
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
  informationMenu = false,
  openInformation,
  onExport,
  onRename,
  isCurrent,
  children,
}: {
  available: boolean;
  informationInitially?: boolean;
  informationOnly?: boolean;
  informationMenu?: boolean;
  openInformation?(menu: boolean): boolean;
  onExport(): void;
  onRename?(): void;
  isCurrent(): boolean;
  children: import("react").ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const [information, setInformation] = useState(informationInitially),
    [menu, setMenu] = useState(false);
  const confirmCopy = () => {
    if (!available || !isCurrent()) return;
    Alert.alert(t("documents.export"), t("documents.shareCopyHelp"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("documents.confirmShareCopy"),
        onPress: () => {
          if (isCurrent()) onExport();
        },
      },
    ]);
  };
  const showMenu = () => {
    if (!isCurrent()) return;
    if (Platform.OS !== "ios") {
      if (onRename || !openInformation?.(true)) setMenu(true);
      return;
    }
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [
          t("documents.fileInfo"),
          t("documents.export"),
          t(onRename ? "documents.renameTitle" : "documents.renameUnavailable"),
          t("documents.sharingUnavailable"),
          t("documents.moveUnavailable"),
          t("documents.removeUnavailable"),
          t("common.cancel"),
        ],
        cancelButtonIndex: 6,
        disabledButtonIndices: [...(!available ? [1] : []), ...(!onRename ? [2] : []), 3, 4, 5],
      },
      (index) => {
        if (!isCurrent()) return;
        if (index === 0 && !openInformation?.(false)) setInformation(true);
        if (index === 1) confirmCopy();
        if (index === 2) onRename?.();
      },
    );
  };
  if (informationOnly) return (
    <View style={styles.content}>
      {children}
      {informationMenu ? (
        <UiButton label={t("documents.export")} disabled={!available} onPress={confirmCopy} />
      ) : null}
      <UiText style={styles.meta}>{t("documents.owningUnavailable")}</UiText>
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
                disabled={!available}
                onPress={() => {
                  setMenu(false);
                  confirmCopy();
                }}
              />
            ) : null}
            {menu && onRename ? <UiButton label={t("documents.renameTitle")} onPress={() => { setMenu(false); onRename(); }} /> : null}
            <UiText style={styles.meta}>{t("documents.owningUnavailable")}</UiText>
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
    identity: { flexDirection: "row", alignItems: "center", gap: visual.space.card },
    copy: { flex: 1, gap: 4 },
    section: { gap: visual.space.card },
    summary: { gap: visual.space.heading },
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
