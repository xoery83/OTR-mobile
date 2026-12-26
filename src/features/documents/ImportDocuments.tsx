import { isImportOriginalPreviewAvailable } from "@/native/importOriginalPreview";
import { ScrollView, StyleSheet, View } from "react-native";
import type {
  ImportDocument,
  ImportDocumentScope,
} from "@/data/repositories/importDocumentsRepository";
import { AppIcon } from "@/components/AppIcon";
import { captureDocumentRow, documentSourceLabel, formatDocumentSize } from "./documentListPresentation";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t, formatUiDate } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { DocumentFileSummary } from "./DocumentFileSummary";

const matches = (document: ImportDocument, accountId: string, tripId: string | null) =>
  document.accountId === accountId && document.tripId === tripId;
const recordedTime = (at: string) =>
  formatUiDate(new Date(at), {
    // ui-foundation-exception: string -- Intl dateStyle option, not user copy
    dateStyle: "medium",
    // ui-foundation-exception: string -- Intl timeStyle retains recorded seconds
    timeStyle: "medium",
  });

// Display metadata only; custody verification and preview eligibility remain separate.
const documentFormat = (document: ImportDocument) =>
  document.kind === "FILE"
    ? document.declaredContentType === "application/pdf"
      ? t("attachment.pdf")
      : document.declaredContentType?.startsWith("image/")
        ? t("importDocuments.format.IMAGE")
        : document.declaredContentType === "text/plain"
          ? t("importDocuments.format.TEXT")
          : t("importDocuments.format.FILE")
    : t(`importDocuments.format.${document.kind}`);

// Native owns the route/pager. These Import-only views receive scoped repository observations.
export function ImportDocumentsList({
  documents,
  scope,
  accountId,
  tripId,
  loading,
  error,
  hasMore,
  isCurrent,
  onOpen,
  onMore,
  onRefresh,
}: {
  documents: readonly ImportDocument[];
  scope: ImportDocumentScope;
  accountId: string;
  tripId: string | null;
  loading: boolean;
  error: boolean;
  hasMore: boolean;
  isCurrent(): boolean;
  onOpen(captureId: string): void;
  onMore(): void;
  onRefresh(): void;
}) {
  useUiLocale();
  const s = useThemedStyles(styles);
  const expectedTrip = scope === "PERSONAL_INBOX" ? null : tripId;
  const invalid =
    !isCurrent() ||
    (scope === "TRIP" && !tripId) ||
    documents.some((doc) => !matches(doc, accountId, expectedTrip));
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={s.body}
      contentContainerStyle={s.content}
    >
      <UiSection
        title={t(scope === "TRIP" ? "importDocuments.trip" : "importDocuments.inbox")}
      >
        <UiButton
          label={t("capture.activityRefresh")}
          variant="text"
          disabled={loading}
          onPress={() => {
            if (isCurrent()) onRefresh();
          }}
        />
        {loading ? (
          <UiText accessibilityLiveRegion="polite" style={s.meta}>
            {t("importDocuments.loading")}
          </UiText>
        ) : null}
        {error || invalid ? (
          <UiText accessibilityRole="alert" style={s.meta}>
            {t("importDocuments.unavailable")}
          </UiText>
        ) : null}
        {!loading && !error && !invalid && !documents.length ? (
          <UiText style={s.meta}>{t("importDocuments.empty")}</UiText>
        ) : null}
      </UiSection>
      {!invalid
        ? documents.map((doc) => (
            <UiSection key={doc.captureId}>
              <UiText accessibilityRole="header" style={s.title}>
                {doc.originalFilename ??
                  t(doc.kind === "TEXT" ? "capture.ai.submittedText" : "capture.unnamed")}
              </UiText>
              <UiText style={s.meta}>{documentFormat(doc)}</UiText>
              <UiText style={s.meta}>{recordedTime(doc.recordedAt)}</UiText>
              <UiText style={s.meta}>{t("importDocuments.private")}</UiText>
              <UiText style={s.meta}>
                {t(
                  doc.custody === "UNAVAILABLE"
                    ? "importDocuments.originalUnavailable"
                    : doc.cloudOriginal === "INBOX" ? "documents.originalCloud" : "importDocuments.localRecorded",
                )}
              </UiText>
              <UiButton
                label={t("importDocuments.details")}
                variant="secondary"
                onPress={() => {
                  if (isCurrent()) onOpen(doc.captureId);
                }}
              />
            </UiSection>
          ))
        : null}
      {hasMore && !invalid ? (
        <UiButton
          label={t("capture.activityMore")}
          variant="secondary"
          disabled={loading}
          onPress={() => {
            if (isCurrent()) onMore();
          }}
        />
      ) : null}
    </ScrollView>
  );
}

export function ImportDocumentDetail({
  document,
  linkedItems,
  linksUnavailable = false,
  linksLoading = false,
  systemOpen = false,
  onRetryLinks,
  accountId,
  tripId,
  original,
  opening,
  error,
  isCurrent,
  showBackdrop = false,
  onOpenOriginal,
  onOpenActivity,
}: {
  document: ImportDocument;
  linkedItems?: number | null;
  linksUnavailable?: boolean;
  linksLoading?: boolean;
  systemOpen?: boolean;
  onRetryLinks?(): void;
  accountId: string;
  tripId: string | null;
  original?: { captureId: string; sha256: string; text: string } | null;
  opening: boolean;
  error: boolean;
  isCurrent(): boolean;
  showBackdrop?: boolean;
  onOpenOriginal(captureId: string): void;
  onOpenActivity?(jobId: string): void;
}) {
  useUiLocale();
  const s = useThemedStyles(styles);
  if ((!isCurrent() && !showBackdrop) || !matches(document, accountId, tripId))
    return (
      <View style={s.body}>
        <UiText accessibilityRole="alert">{t("importDocuments.unavailable")}</UiText>
      </View>
    );
  const canOpenOriginal =
    document.custody !== "UNAVAILABLE" &&
    (systemOpen ? document.localAvailable === true || document.cloudOriginal === "INBOX" : document.kind === "TEXT" ||
      (document.kind === "FILE" && document.declaredContentType === "text/plain") ||
      isImportOriginalPreviewAvailable());
  const open = () => {
    if (!opening && canOpenOriginal && isCurrent()) onOpenOriginal(document.captureId);
  };
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={s.body}
      contentContainerStyle={s.content}
    >
      {systemOpen ? (
        <>
          <DocumentFileSummary entry={captureDocumentRow(document, t("capture.ai.submittedText"))} />
          {canOpenOriginal ? (
            <UiButton label={t("importDocuments.openOriginal")} disabled={opening} onPress={open} />
          ) : null}
          {error ? <UiText accessibilityRole="alert">{t("documents.originalOpenFailed")}</UiText> : null}
        </>
      ) : (
        <UiSection
          title={
            document.originalFilename ??
            t(document.kind === "TEXT" ? "capture.ai.submittedText" : "capture.unnamed")
          }
        >
          <View style={s.identity}>
            <AppIcon
              name={
                document.kind === "TEXT" || document.declaredContentType === "text/plain"
                  ? "text.alignleft"
                  : document.declaredContentType === "application/pdf"
                    ? "doc.richtext"
                    : document.declaredContentType?.startsWith("image/")
                      ? "photo"
                      : "doc"
              }
              size={24}
              color={s.meta.color}
            />
            <UiText style={s.meta}>
              {documentFormat(document)}
              {document.byteCount != null
                ? ` · ${formatDocumentSize(document.byteCount)}`
                : ""}
            </UiText>
          </View>
          {document.acquisitionSource ? (
            <UiText style={s.meta}>
              {t("documents.sourceMetadata", {
                source: t(documentSourceLabel[document.acquisitionSource]),
              })}
            </UiText>
          ) : null}
          <UiText style={s.meta}>{recordedTime(document.recordedAt)}</UiText>
          <UiText style={s.meta}>{t("importDocuments.private")}</UiText>
          <UiText style={s.meta}>
            {t(document.cloudOriginal === "INBOX" ? document.localAvailable ? "documents.originalLocal" : "documents.originalCloud" : "importDocuments.custodyExplanation")}
          </UiText>
          <UiButton
            label={t("importDocuments.openOriginal")}
            disabled={opening || !canOpenOriginal}
            onPress={open}
          />
          {error ? (
            <UiText accessibilityRole="alert">
              {t("importDocuments.originalUnavailable")}
            </UiText>
          ) : null}
          {original?.captureId === document.captureId &&
          original.sha256 === document.sha256 ? (
            <UiText selectable style={s.copy}>
              {original.text}
            </UiText>
          ) : null}
        </UiSection>
      )}
      {linksLoading ? (
        <UiText accessibilityLiveRegion="polite" style={s.meta}>
          {t("common.loading")}
        </UiText>
      ) : linksUnavailable ? (
        <View>
          <UiText style={s.meta}>{t("importDocuments.itemLinksUnavailable")}</UiText>
          {onRetryLinks ? (
            <UiButton
              label={t("capture.activityRefresh")}
              variant="text"
              onPress={() => {
                if (isCurrent()) onRetryLinks();
              }}
            />
          ) : null}
        </View>
      ) : linkedItems !== null && linkedItems !== undefined ? (
        <UiText style={s.meta}>
          {t("importDocuments.importedItems", { count: linkedItems })}
        </UiText>
      ) : null}
      {document.jobId && document.batchId && document.inputId && onOpenActivity ? (
        <UiButton
          label={t("importDocuments.openBatch")}
          variant="secondary"
          onPress={() => {
            if (isCurrent()) onOpenActivity(document.jobId!);
          }}
        />
      ) : null}
    </ScrollView>
  );
}
const styles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flexGrow: 0, flexShrink: 1, backgroundColor: colors.background },
    content: { padding: visual.space.page, gap: visual.space.card },
    identity: { flexDirection: "row", alignItems: "center", gap: visual.space.card },
    title: { color: colors.textPrimary, ...visual.type.row },
    copy: { color: colors.textPrimary, ...visual.type.row },
    meta: { color: colors.textSecondary, ...visual.type.meta },
  });
