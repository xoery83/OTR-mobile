import { useCallback, useRef, useState, type ReactNode } from "react";
import { router, useFocusEffect } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { localItemImportOriginals } from "@/data/operations/localItemImportOriginals";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { coreDocumentDisplayTitle, documentFormat, documentFormatLabel } from "@/features/documents/documentListPresentation";
import { SheetActionOverlay } from "@/components/SheetActionOverlay";
import { ImmersiveSectionCard, ImmersiveSectionRow } from "./ImmersiveSectionCard";

type ImportReader = Awaited<ReturnType<typeof localItemImportOriginals>>;
type Document = Pick<
  Awaited<ReturnType<ImportReader["list"]>>[number],
  "id" | "title" | "mediaType" | "sha256" | "byteCount" | "originalFilename"
>;
type Reader = {
  original(id: string): Promise<{ document: Document; bytes: Uint8Array } | null>;
};

export function LocalItemImportOriginals(props: {
  tripId: string;
  itemId: string;
  generation: number;
  revision?: number;
  documentId?: string;
  includeManual?: boolean;
  section?: { onAdd?: () => void; pending?: ReactNode };
}) {
  const { tripId, itemId, generation } = props;
  return (
    <ItemOriginals
      key={`${tripId}:${itemId}:${generation}:${props.documentId ?? ""}`}
      {...props}
    />
  );
}

function ItemOriginals({
  tripId,
  itemId,
  generation,
  revision,
  documentId,
  includeManual,
  section,
}: Parameters<typeof LocalItemImportOriginals>[0]) {
  useUiLocale();
  const current = useRef<symbol | null>(null);
  const previewScope = useRef<symbol | null>(null);
  const immersive = section !== undefined;
  const [documents, setDocuments] = useState<(Document & { canPreview: boolean; core: boolean })[]>([]);
  const [manageableIds, setManageableIds] = useState<string[]>([]);
  const [managing, setManaging] = useState(false);
  const [reader, setReader] = useState<Reader | null>(null);
  const [originalText, setOriginalText] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);

  useFocusEffect(
    useCallback(() => {
      const token = Symbol();
      current.current = token;
      return () => {
        current.current = null;
        setReader(null);
        setDocuments([]);
        setManageableIds([]);
        setManaging(false);
        setOriginalText(null);
        setOpening(false);
        setFailed(false);
      };
    }, []),
  );
  useFocusEffect(
    useCallback(() => {
      const token = current.current;
      previewScope.current = Symbol();
      setOriginalText(null);
      setOpening(false);
      setFailed(false);
      let reading = true;
      const active = () =>
        reading && token !== null && current.current === token && generation === getAccountGeneration();
      void (async () => {
        try {
          const [{ localItemImportOriginals }, { isImportOriginalPreviewAvailable }] =
            await Promise.all([
              import("@/data/operations/localItemImportOriginals"),
              import("@/native/importOriginalPreview"),
            ]);
          if (!active()) return;
          const scoped = await localItemImportOriginals(tripId, itemId, generation).catch(
            () => null,
          );
          const manual =
            includeManual && !documentId
              ? await (
                  await import("@/data/repositories/manualFormDocuments")
                )
                  .readManualFormDocuments(tripId, itemId, generation)
                  .catch(() => null)
              : null;
          const [imported, authored] = await Promise.all([
            (immersive
              ? scoped?.metadata().catch(() => [])
              : scoped?.list().then(rows => rows.map(row => ({ ...row, localAvailable: true }))).catch(() => [])) ?? [],
            manual?.list().catch(() => []) ?? [],
          ]);
          const importedIds = new Set(imported.map(({ id }) => id));
          const local = immersive ? authored.filter(({ id }) => !importedIds.has(id)) : authored;
          const owned = new Set(local.map(({ id }) => id));
          const preview = isImportOriginalPreviewAvailable();
          const available = [
            ...imported.filter(({ id }) => !owned.has(id)).map(row => ({ ...row, core: true })),
            ...local.map(row => ({ ...row, core: false })),
          ].filter(({ id }) => !documentId || id === documentId).map(row => ({
            ...row,
            canPreview: row.localAvailable && (row.mediaType === "text/plain" || preview),
          }));
          if (!active()) return;
          setReader({
            original: async (id) =>
              (owned.has(id) ? await manual?.original(id) : await scoped?.original(id)) ?? null,
          });
          setDocuments(immersive ? available : available.filter(row => row.canPreview));
          if (immersive && scoped) {
            const allowed = await Promise.all(imported.map(async ({ id }) => {
              const actions = await scoped.documentActions(id).catch(() => null);
              return actions && (!actions.renamePending || actions.links.length) ? id : null;
            }));
            if (active()) setManageableIds(allowed.flatMap(id => id ? [id] : []));
          } else setManageableIds([]);
        } catch {
          if (active()) {
            setDocuments([]);
            setManageableIds([]);
          }
        }
      })();
      return () => {
        reading = false;
        previewScope.current = null;
      };
      // The caller invalidates item and attachment reads after a committed change.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tripId, itemId, generation, documentId, includeManual, immersive, revision]),
  );

  async function open(document: Document) {
    const token = current.current;
    const preview = previewScope.current;
    const active = () =>
      token !== null &&
      current.current === token &&
      preview !== null &&
      previewScope.current === preview &&
      generation === getAccountGeneration();
    if (!active() || !reader || opening) return;
    setOpening(true);
    setFailed(false);
    setOriginalText(null);
    let original: Awaited<ReturnType<Reader["original"]>> = null;
    try {
      original = await reader.original(document.id);
      if (!active()) return;
      if (!original) throw Error("IMPORT_ORIGINAL_UNAVAILABLE");
      if (original.document.mediaType === "text/plain") {
        const bytes = original.bytes;
        const encoding =
          bytes[0] === 0xff && bytes[1] === 0xfe
            ? "utf-16le"
            : bytes[0] === 0xfe && bytes[1] === 0xff
              ? "utf-16be"
              : "utf-8";
        setOriginalText(new TextDecoder(encoding, { fatal: true }).decode(bytes));
      } else {
        const { previewImportOriginal } = await import("@/native/importOriginalPreview");
        await previewImportOriginal(original, active);
      }
    } catch {
      if (active()) {
        if (!original) setDocuments(entries => immersive
          ? entries.map(entry => entry.id === document.id ? { ...entry, canPreview: false } : entry)
          : entries.filter(({ id }) => id !== document.id));
        setFailed(true);
      }
    } finally {
      if (active()) setOpening(false);
    }
  }

  if (generation !== getAccountGeneration()) return null;
  const notices = (
    <>
      {originalText !== null ? (
        <>
          <UiText>{originalText}</UiText>
          <UiButton variant="text" label={t("common.close")} onPress={() => setOriginalText(null)} />
        </>
      ) : null}
      {failed ? <UiText accessibilityRole="alert">{t("importDocuments.originalUnavailable")}</UiText> : null}
    </>
  );
  const title = (document: Document) => coreDocumentDisplayTitle(document, t("capture.ai.submittedText"));
  if (section) {
    const manageable = documents.filter(({ id }) => manageableIds.includes(id));
    const active = () => current.current !== null && generation === getAccountGeneration();
    const openDetails = (documentId: string) => {
      if (!active()) return;
      setManaging(false);
      router.push({ pathname: "/document-detail", params: {
        origin: "CORE", tripId, documentId,
      } });
    };
    if (!documents.length && !section.onAdd && !section.pending && !failed) return null;
    return (
      <ImmersiveSectionCard title={t("fidelity.attachmentsTitle")} icon="paperclip" count={documents.length}
        manage={manageable.length ? { label: t("fidelity.manageAttachments"), onPress: () => {
          if (active()) setManaging(true);
        } } : undefined}>
        {documents.map(document => {
          const format = documentFormat(document);
          const kind = t(documentFormatLabel[format]);
          const size = t("documents.byteSize", { count: formatUiNumber(document.byteCount) });
          return (
            <ImmersiveSectionRow key={document.id} title={title(document)}
              meta={[kind, size, !document.canPreview && t("documents.originalUnavailable")].filter(Boolean).join(" · ")}
              icon={format === "IMAGE" ? "photo" : format === "PDF" ? "doc.richtext" : "doc"}
              onPress={document.canPreview ? () => void open(document)
                : document.core ? () => openDetails(document.id) : undefined} disabled={opening} />
          );
        })}
        {notices}
        {section.pending}
        {section.onAdd ? <ImmersiveSectionRow title={t("fidelity.addAttachment")} icon="plus.circle" action onPress={section.onAdd} /> : null}
        {managing && manageable.length ? (
          <SheetActionOverlay title={t("fidelity.manageAttachments")} busy={false} onClose={() => setManaging(false)}>
            {manageable.map(document => (
              <ImmersiveSectionRow key={document.id} title={title(document)} icon="doc" onPress={() => openDetails(document.id)} />
            ))}
          </SheetActionOverlay>
        ) : null}
      </ImmersiveSectionCard>
    );
  }
  if (!documents.length && !failed) return null;
  return (
    <UiSection title={t("fidelity.attachmentsTitle")}>
      {documents.map(document => (
        <UiButton key={document.id} label={title(document)} variant="text" disabled={opening} onPress={() => void open(document)} />
      ))}
      {notices}
    </UiSection>
  );
}
