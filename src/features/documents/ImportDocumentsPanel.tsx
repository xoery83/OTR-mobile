import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DocumentActions } from "./CoreDocumentDetail";
import { DocumentFileSummary } from "./DocumentFileSummary";
import { captureDocumentRow, isNativeDocumentPreviewMedia } from "./documentListPresentation";
import { ScrollView } from "react-native";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { useUiTheme } from "@/ui/theme";
import { t } from "@/ui/locale";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import type {
  ImportDocument,
  ImportDocumentScope,
} from "@/data/repositories/importDocumentsRepository";
import { verifyUtf8TextFile } from "@/domain/capture/utf8TextFile";
import { ImportDocumentDetail, ImportDocumentsList } from "./ImportDocuments";

type Props = {
  accountId: string;
  tripId: string | null;
  scope: ImportDocumentScope;
  captureId?: string;
  originalBatchId?: string;
  onOriginalDismiss?(): void;
  showHistoricalLinks?: boolean;
  detailActions?: boolean;
  informationInitially?: boolean;
  informationOnly?: boolean;
  claimInitialPreview?: () => boolean;
  onInformationVerified?(): (() => void) | undefined;
  openInformation?(): boolean;
  showBackdrop?: boolean;
  isCurrent(): boolean;
  onOpenDocument(captureId: string): void;
  onOpenActivity(jobId: string): void;
  previewOriginal?(
    original: { document: ImportDocument; bytes: Uint8Array },
    isCurrent: () => boolean,
    displayName: string,
  ): Promise<void>;
};

// Native owns routing; an identity change remounts this private read surface.
export function ImportDocumentsPanel(props: Props) {
  return (
    <ScopedDocuments
      key={`${props.accountId}:${props.scope}:${props.tripId ?? ""}:${props.captureId ?? ""}:${props.originalBatchId ?? ""}`}
      {...props}
    />
  );
}
function ScopedDocuments(props: Props) {
  const colors = useUiTheme();
  const [linkedItems, setLinkedItems] = useState<number | null>(null);
  const [linksUnavailable, setLinksUnavailable] = useState(false);
  const [linksLoading, setLinksLoading] = useState(
    props.scope === "TRIP" && props.showHistoricalLinks !== false,
  );
  const [linksRetry, setLinksRetry] = useState(0);
  const [documents, setDocuments] = useState<ImportDocument[]>([]);
  const inventory = useRef(documents);
  const [document, setDocument] = useState<ImportDocument | null>(null);
  const [original, setOriginal] = useState<{
    captureId: string;
    sha256: string;
    text: string;
  } | null>(null);
  const openingOriginal = useRef(false);
  const [uploadState, setUploadState] = useState<"idle" | "saving" | "queued" | "failed" | "verified" | "conflict">("idle");
  const [loading, setLoading] = useState(true),
    [opening, setOpening] = useState(false);
  const [error, setError] = useState(false),
    [hasMore, setHasMore] = useState(false);
  const { onInformationVerified } = props;
  useLayoutEffect(() => {
    if (document && !loading && !error) return onInformationVerified?.();
  }, [onInformationVerified, document, loading, error]);
  const generation = useRef(getAccountGeneration()),
    alive = useRef(true),
    sequence = useRef(0);
  const visible = props.isCurrent();
  const wasVisible = useRef(visible);
  const view = useRef(props.isCurrent);
  useLayoutEffect(() => {
    view.current = props.isCurrent;
  }, [props.isCurrent]);
  const scopeCurrent = () =>
    alive.current && generation.current === getAccountGeneration();
  const current = () => scopeCurrent() && view.current();
  async function reader() {
    if (!current()) throw Error("DOCUMENTS_STALE");
    const [{ requireActiveUserId }, { getDefaultImportDocumentsRepository }] =
      await Promise.all([
        import("@/data/auth/authRepository"),
        import("@/data/operations/defaultImportDocuments"),
      ]);
    if (!current()) throw Error("DOCUMENTS_STALE");
    const context = await captureAccountRequestContext(
      props.scope === "TRIP" ? (props.tripId ?? "") : "",
      requireActiveUserId,
    );
    if (!current() || context.accountId !== props.accountId)
      throw Error("DOCUMENTS_STALE");
    const repository = await getDefaultImportDocumentsRepository();
    if (!current()) throw Error("DOCUMENTS_STALE");
    return { context, repository };
  }
  async function load(more = false) {
    if (!current() || documents !== inventory.current) return;
    const request = ++sequence.current;
    try {
      const { context, repository } = await reader();
      if (!current() || request !== sequence.current) return;
      setLoading(true);
      setError(false);
      if (props.captureId) {
        const next = props.originalBatchId
          ? await repository.readBatchMaterial(context, props.scope, props.captureId)
          : await repository.read(context, props.scope, props.captureId);
        if (current() && request === sequence.current) setDocument(next);
      } else {
        const tail = more ? documents.at(-1) : undefined;
        const next = await repository.list(
          context,
          props.scope,
          tail
            ? { before: { recordedAt: tail.recordedAt, captureId: tail.captureId } }
            : {},
        );
        if (current() && request === sequence.current) {
          const refreshed = more
            ? [
                ...documents,
                ...next.filter(
                  (row) => !documents.some((old) => old.captureId === row.captureId),
                ),
              ]
            : next;
          inventory.current = refreshed;
          setDocuments(refreshed);
          setHasMore(next.length === 30);
        }
      }
    } catch {
      if (current() && request === sequence.current) setError(true);
    } finally {
      if (scopeCurrent() && request === sequence.current) setLoading(false);
    }
  }
  async function openOriginal(captureId: string, intent: "OPEN" | "PREVIEW" | "SHARE" = "OPEN") {
    if (!current() || openingOriginal.current || captureId !== props.captureId) return;
    openingOriginal.current = true;
    const request = ++sequence.current;
    setOpening(true);
    setError(false);
    setOriginal(null);
    try {
      const { context, repository } = await reader();
      const batchDocument = props.originalBatchId
        ? await repository.readBatchMaterial(context, props.scope, captureId)
        : null;
      if (!current() || request !== sequence.current) return;
      if (props.originalBatchId && batchDocument?.batchId !== props.originalBatchId)
        throw Error("DOCUMENTS_SCOPE_MISMATCH");
      const scope = batchDocument?.tripId === null ? "PERSONAL_INBOX" : props.scope;
      const retained = await repository.original(context, scope, captureId);
      if (current() && request === sequence.current && retained.document.cloudOriginal === "INBOX")
        setDocument(retained.document);
      if (props.originalBatchId) {
        const after = await repository.readBatchMaterial(context, props.scope, captureId);
        if (
          after.tripId !== retained.document.tripId ||
          after.sha256 !== retained.document.sha256 ||
          after.batchId !== props.originalBatchId ||
          retained.document.batchId !== props.originalBatchId
        )
          throw Error("DOCUMENTS_ORIGINAL_CHANGED");
      }
      if (!current() || request !== sequence.current) return;
      if (props.detailActions && !props.originalBatchId) {
        const { isImportOriginalPreviewAvailable, previewImportOriginal, shareImportOriginal } =
          await import("@/native/importOriginalPreview");
        const preview = intent === "PREVIEW" || (intent === "OPEN" &&
          isNativeDocumentPreviewMedia(retained.document.declaredContentType) && isImportOriginalPreviewAvailable());
        const open = preview ? (props.previewOriginal ?? previewImportOriginal) : shareImportOriginal;
        const name = retained.document.kind === "TEXT" && !retained.document.originalFilename
          ? `${t("capture.ai.submittedText")}.txt` : retained.document.originalFilename ?? t("capture.unnamed");
        if (current() && request === sequence.current)
          await open(retained, () => current() && request === sequence.current, name);
      } else if (
        retained.document.kind === "TEXT" ||
        (retained.document.kind === "FILE" &&
          retained.document.declaredContentType === "text/plain")
      ) {
        const text =
          retained.document.kind === "TEXT"
            ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
                retained.bytes,
              )
            : verifyUtf8TextFile(
                retained.bytes,
                retained.document.originalFilename,
                retained.document.declaredContentType,
              ).text;
        if (current() && request === sequence.current && retained.document.sha256)
          setOriginal({ captureId, sha256: retained.document.sha256, text });
      } else {
        const preview =
          props.previewOriginal ??
          (await import("@/native/importOriginalPreview")).previewImportOriginal;
        if (!current() || request !== sequence.current) return;
        await preview(
          retained,
          () => current() && request === sequence.current,
          retained.document.originalFilename ?? t("capture.unnamed"),
        );
        if (current() && request === sequence.current) props.onOriginalDismiss?.();
      }
    } catch {
      if (current() && request === sequence.current) setError(true);
    } finally {
      openingOriginal.current = false;
      if (scopeCurrent()) setOpening(false);
    }
  }
  const localInboxId = props.scope === "PERSONAL_INBOX" && !props.originalBatchId &&
    process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX === "1" &&
    process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT === props.accountId &&
    document?.localAvailable && document.custody === "LOCAL_RECORDED" && document.kind === "FILE" &&
    document.declaredContentType === "application/pdf" && document.byteCount &&
    document.byteCount <= 10 * 1024 ** 2 ? document.captureId : null;
  useEffect(() => {
    if (!localInboxId || !visible) return;
    let canceled = false;
    let stop: (() => void) | undefined;
    const scope = { accountId: props.accountId, tripId: "", generation: generation.current };
    void import("@/data/operations/defaultImportDocuments")
      .then(({ watchPrivateInboxCopy }) => watchPrivateInboxCopy(scope, localInboxId, (state) => {
        if (!canceled && scope.generation === getAccountGeneration()) setUploadState(state);
      }))
      .then((unsubscribe) => { if (canceled) unsubscribe(); else stop = unsubscribe; })
      .catch(() => undefined);
    return () => { canceled = true; stop?.(); };
  }, [props.accountId, localInboxId, visible]);
  const { claimInitialPreview } = props;
  useEffect(() => {
    if ((!document?.localAvailable && document?.cloudOriginal !== "INBOX") || loading || error || !visible || !claimInitialPreview) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active && claimInitialPreview()) return openOriginal(document.captureId, "PREVIEW");
    });
    return () => { active = false; };
  }, [document, error, loading, openOriginal, claimInitialPreview, visible]);
  useEffect(() => {
    alive.current = true;
    void Promise.resolve().then(() => {
      if (props.originalBatchId && props.captureId) return openOriginal(props.captureId);
      return load();
    });
    return () => {
      alive.current = false;
    };
    // Identity changes remount the keyed private surface.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!props.originalBatchId && visible && !wasVisible.current)
      void Promise.resolve().then(() => load());
    wasVisible.current = visible;
    // A retained view reloads only when it becomes visible again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  useEffect(() => {
    if (
      !document ||
      document.tripId === null ||
      props.scope !== "TRIP" ||
      !visible ||
      props.showHistoricalLinks === false
    )
      return;
    let canceled = false;
    void (async () => {
      setLinksLoading(true);
      setLinksUnavailable(false);
      const { context } = await reader();
      if (canceled || !current()) return;
      setLinkedItems(null);
      const { readDefaultImportDocumentItems } =
        await import("@/data/operations/importDocumentItems");
      if (canceled || !current()) return;
      const items = await readDefaultImportDocumentItems(
        context,
        props.scope,
        document,
        () => !canceled && current(),
      );
      if (!canceled && current()) setLinkedItems(items === null ? null : items.length);
    })()
      .catch(() => {
        if (!canceled && current()) setLinksUnavailable(true);
      })
      .finally(() => {
        if (!canceled && current()) setLinksLoading(false);
      });
    return () => {
      canceled = true;
    };
    // Parent scope remounts on Account/Trip/Capture identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, visible, linksRetry]);
  if (props.originalBatchId && props.captureId) {
    return (
      <ScrollView keyboardShouldPersistTaps="handled">
        <UiSection>
          {original ? (
            <UiText selectable style={{ color: colors.textPrimary }}>
              {original.text}
            </UiText>
          ) : error ? (
            <>
              <UiText accessibilityRole="alert" style={{ color: colors.textPrimary }}>
                {t("importDocuments.originalUnavailable")}
              </UiText>
              <UiButton
                variant="text"
                label={t("capture.history.retryOriginal")}
                onPress={() => void openOriginal(props.captureId!)}
              />
            </>
          ) : (
            <UiText
              accessibilityLiveRegion="polite"
              style={{ color: colors.textSecondary }}
            >
              {t("common.loading")}
            </UiText>
          )}
        </UiSection>
      </ScrollView>
    );
  }
  if (props.informationOnly && !document) return (
    <UiText accessibilityRole={error ? "alert" : undefined} style={{ color: colors.textPrimary }}>
      {t(error ? "documents.denied" : "common.loading")}
    </UiText>
  );
  if (props.captureId && document) {
    const detail = (
      <ImportDocumentDetail
        document={document}
        systemOpen={props.detailActions === true}
        linkedItems={linkedItems}
        linksUnavailable={linksUnavailable}
        linksLoading={linksLoading}
        onRetryLinks={() => {
          if (current() && !linksLoading) setLinksRetry((value) => value + 1);
        }}
        accountId={props.accountId}
        tripId={document.tripId}
        original={original}
        opening={opening}
        error={error}
        isCurrent={current}
        showBackdrop={props.showBackdrop}
        onOpenOriginal={(id) => {
          void openOriginal(id);
        }}
        onOpenActivity={props.onOpenActivity}
      />
    );
    if (!props.detailActions) return detail;
    return (
      <>
        <DocumentActions
          available={document.localAvailable === true || document.cloudOriginal === "INBOX"}
          informationInitially={props.informationInitially}
          informationOnly={props.informationOnly}
          openInformation={props.openInformation}
          isCurrent={current}
          opening={opening}
          onOpenOriginal={() => void openOriginal(document.captureId)}
          onShareCopy={() => void openOriginal(document.captureId, "SHARE")}
        >
          <DocumentFileSummary entry={captureDocumentRow(document, t("capture.ai.submittedText"))} />
          {localInboxId && (document.cloud || uploadState === "verified" || uploadState === "conflict") ? (
            <UiText style={{ color: colors.textSecondary }} accessibilityLiveRegion="polite">
              {t(document.cloud || uploadState === "verified" ? "documents.uploadVerified" : "documents.uploadConflict")}
            </UiText>
          ) : localInboxId ? (
            <UiButton
              label={t(uploadState === "queued" ? "documents.uploadQueued" :
                uploadState === "failed" ? "documents.uploadRetry" : "documents.uploadPrivate")}
              disabled={uploadState === "saving" || uploadState === "queued"}
              onPress={() => {
                if (!current()) return;
                setUploadState("saving");
                const scope = { accountId: props.accountId, tripId: "", generation: generation.current };
                void import("@/data/operations/defaultImportDocuments")
                  .then(({ savePrivateInboxCopy }) => savePrivateInboxCopy(scope, document.captureId))
                  .then(() => { if (current()) setUploadState((state) => state === "saving" ? "queued" : state); })
                  .catch(() => { if (current()) setUploadState("failed"); });
              }}
            />
          ) : null}
          {props.informationOnly && error ? (
            <UiText accessibilityRole="alert">{t("documents.originalOpenFailed")}</UiText>
          ) : null}
        </DocumentActions>
        {props.informationOnly ? null : detail}
      </>
    );
  }
  return (
    <ImportDocumentsList
      documents={documents}
      scope={props.scope}
      accountId={props.accountId}
      tripId={props.tripId}
      loading={loading}
      error={error}
      hasMore={hasMore}
      isCurrent={current}
      onOpen={props.onOpenDocument}
      onMore={() => {
        if (!loading) void load(true);
      }}
      onRefresh={() => {
        if (!loading) void load();
      }}
    />
  );
}
