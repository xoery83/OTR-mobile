import type { ImportDocument } from "@/data/repositories/importDocumentsRepository";
import { formatUiNumber, t } from "@/ui/locale";

export function formatDocumentSize(bytes: number): string {
  if (bytes < 1_000)
    return t("documents.byteSize", { count: formatUiNumber(bytes) });
  const megabytes = bytes >= 1_000_000;
  return formatUiNumber(bytes / (megabytes ? 1_000_000 : 1_000), {
    style: "unit",
    unit: megabytes ? "megabyte" : "kilobyte",
    maximumFractionDigits: 1,
  });
}

export type DocumentListEntry = {
  id: string;
  tripId?: string | null;
  tripTitle?: string;
  sha256?: string;
  canOpenOriginal?: boolean;
  cloud?: { accessRevision?: number; contentVersion: number; receipt: string; revision: number; owner: boolean; retainedSource: boolean };
  source?: "files" | "photos" | "camera" | "magic_input" | "clipboard" | null;
  retainedText?: string | null;
  captureId?: string;
  acquiredAt?: string | null;
  linkedItemCount?: number;
  origin: "CORE" | "CAPTURE";
  title: string;
  mediaType: string | null;
  byteCount: number | null;
  recordedAt: string | null;
  localAvailable: boolean;
  visibility: "PRIVATE" | "GROUP" | "SELECTED_PERSONS";
};
// Keep the previous qualified list as the backdrop only while its access is current.
export function showDocumentDirectoryRows(
  visible: boolean,
  rowsQualified: boolean,
  acceptedAccessScope: symbol | undefined,
  accessScope: symbol,
) {
  return visible ? rowsQualified : acceptedAccessScope === accessScope;
}

export type DocumentFormat = "ALL" | "PDF" | "IMAGE" | "TEXT" | "PRIVATE" | "OFFLINE";
export function coreDocumentDisplayTitle(
  entry: Pick<DocumentListEntry, "title" | "mediaType">,
  submittedTextLabel: string,
) {
  return entry.mediaType === "text/plain" && entry.title === entry.mediaType
    ? submittedTextLabel
    : entry.title;
}

export function documentFormat(entry: Pick<DocumentListEntry, "mediaType">) {
  return entry.mediaType === "application/pdf"
    ? "PDF"
    : entry.mediaType?.startsWith("image/")
      ? "IMAGE"
      : entry.mediaType === "text/plain"
        ? "TEXT"
        : "FILE";
}
// These are the retained formats accepted by the versioned native original viewer.
const nativePreviewMediaTypes = new Set([
  "application/pdf", "image/jpeg", "image/png", "image/heic",
  "image/heif", "image/webp", "image/gif",
]);

export function isNativeDocumentPreviewMedia(mediaType: string | null | undefined) {
  return !!mediaType && nativePreviewMediaTypes.has(mediaType);
}

export function filterDocumentRows(
  rows: readonly DocumentListEntry[],
  format: DocumentFormat,
) {
  return rows.filter(
    (entry) =>
      format === "ALL" ||
      (format === "PRIVATE"
        ? entry.visibility === "PRIVATE"
        : format === "OFFLINE"
          ? entry.localAvailable
          : documentFormat(entry) === format),
  );
}
export function captureDocumentRow(
  doc: ImportDocument,
  fallbackTitle: string,
): DocumentListEntry {
  return {
    id: doc.captureId,
    captureId: doc.captureId,
    acquiredAt: doc.recordedAt,
    origin: "CAPTURE",
    ...(doc.cloud ? { cloud: { ...doc.cloud, retainedSource: false } } : {}),
    title: doc.originalFilename ?? fallbackTitle,
    sha256: doc.sha256 ?? undefined,
    mediaType: doc.kind === "TEXT" ? "text/plain" : doc.declaredContentType,
    byteCount: doc.byteCount,
    recordedAt: doc.recordedAt,
    visibility: "PRIVATE",
    localAvailable: doc.localAvailable === true,
    source: doc.acquisitionSource,
    retainedText: doc.retainedText,
  };
}

export const documentFormatLabel = {
  PDF: "attachment.pdf",
  IMAGE: "importDocuments.format.IMAGE",
  TEXT: "importDocuments.format.TEXT",
  FILE: "importDocuments.format.FILE",
} as const;

// Search only retained filenames/metadata; no OCR or inferred model text.
export function searchDocumentRows(rows: readonly DocumentListEntry[], query: string) {
  const words = query
    .trim()
    .normalize("NFKC")
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const groups = new Map<string, DocumentListEntry[]>();
  for (const row of rows) {
    if (
      !words.every((word) =>
        [row.title, row.retainedText ?? ""]
          .join(" ")
          .normalize("NFKC")
          .toLocaleLowerCase()
          .includes(word),
      )
    )
      continue;
    const key =
      !row.cloud && row.visibility === "PRIVATE" && row.sha256 && row.byteCount
        ? `${row.sha256}:${row.byteCount}:${row.mediaType}`
        : `${row.origin}:${row.tripId ?? ""}:${row.id}`;
    const group = groups.get(key) ?? [];
    if (
      !group.some(
        (entry) =>
          entry.id === row.id &&
          entry.tripId === row.tripId &&
          entry.origin === row.origin,
      )
    )
      group.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function mergeDocumentRows(
  core: readonly DocumentListEntry[],
  captured: readonly DocumentListEntry[],
) {
  return [
    ...core.map((row) => {
      const original = captured.find(
        (candidate) =>
          !row.cloud && row.visibility === "PRIVATE" && row.canOpenOriginal !== false &&
          row.sha256 &&
          candidate.sha256 === row.sha256 &&
          candidate.byteCount === row.byteCount &&
          candidate.mediaType === row.mediaType,
      );
      return original
        ? {
            ...row,
            captureId: original.id,
            acquiredAt: original.recordedAt,
            source: original.source,
            retainedText: original.retainedText,
          }
        : row;
    }),
    ...captured.filter(
      (row) =>
        !core.some(
          (accepted) =>
            !accepted.cloud && accepted.visibility === "PRIVATE" && accepted.canOpenOriginal !== false &&
            row.sha256 &&
            accepted.sha256 === row.sha256 &&
            accepted.byteCount === row.byteCount &&
            accepted.mediaType === row.mediaType,
        ),
    ),
  ];
}

export type DocumentSearchFilters = {
  visibility?: DocumentListEntry["visibility"];
  storage?: "LOCAL" | "UNAVAILABLE";
  source?: NonNullable<DocumentListEntry["source"]>;
  relation?: "LINKED" | "UNLINKED" | "MULTIPLE";
  from?: Date;
  to?: Date;
};
export function filterDocumentSearch(
  rows: readonly DocumentListEntry[],
  filters: DocumentSearchFilters,
) {
  const day = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return rows.filter((row) => {
    if (filters.relation) {
      if (row.linkedItemCount === undefined) return false;
      if (filters.relation === "LINKED" && row.linkedItemCount < 1) return false;
      if (filters.relation === "UNLINKED" && row.linkedItemCount !== 0) return false;
      if (filters.relation === "MULTIPLE" && row.linkedItemCount < 2) return false;
    }
    if (filters.visibility && row.visibility !== filters.visibility) return false;
    if (filters.storage && row.localAvailable !== (filters.storage === "LOCAL"))
      return false;
    if (filters.source && row.source !== filters.source) return false;
    if (filters.from || filters.to) {
      if (!row.recordedAt) return false;
      const at = new Date(row.recordedAt);
      if (
        !Number.isFinite(at.getTime()) ||
        (filters.from && day(at) < day(filters.from)) ||
        (filters.to && day(at) > day(filters.to))
      )
        return false;
    }
    return true;
  });
}

// Positive scroll/restored offsets collapse chrome; inset resets alone never reopen it.
export function documentChromeAfterScroll(
  collapsed: boolean,
  offset: number,
  distance: number,
  dragging: boolean,
) {
  if (offset > 6) return true;
  if (!dragging) return collapsed;
  if (distance > 6) return true;
  if (distance < -6 && offset <= 0) return false;
  return collapsed;
}

// Explicit denial is different from a missing offline cache or an unreadable projection.
export function documentReadFailure(error: unknown, offline: boolean) {
  const code = error instanceof Error ? error.message : "";
  if (
    [
      "DOCUMENTS_TRIP_ACCESS",
      "CORE_ACCESS_REVOKED",
      "DOCUMENT_ACCESS_CHANGED",
      "DOCUMENTS_SCOPE_MISMATCH",
    ].includes(code)
  )
    return "DENIED";
  if (offline || code === "DOCUMENTS_LOCAL_STATE_UNKNOWN") return "OFFLINE_UNKNOWN";
  return "FAILED";
}

export const documentSourceLabel = {
  files: "documents.sourceFiles",
  photos: "documents.sourcePhotos",
  camera: "documents.sourceCamera",
  magic_input: "documents.sourceText",
  clipboard: "documents.sourcePaste",
} as const;
