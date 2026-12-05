import { assertAccountRequestContext } from "@/data/auth/accountRequestContext";
import { CAPTURE_LIMITS } from "@/domain/capture/localCapture";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";

export type ItemOriginalSource = "photos" | "files";

function canAttachMedia(mediaType: string | null, pdfAllowed: boolean) {
  return mediaType === "image/jpeg" || mediaType === "image/png" ||
    mediaType === "image/heic" || mediaType === "image/heif" ||
    (pdfAllowed && mediaType === "application/pdf");
}

export async function readItemDocumentLinkPicker(
  tripId: string,
  itemId: string,
  generation: number,
  expectedItemPredecessor?: string,
) {
  const [
    { requireAdoptedUserId },
    { readInitializedDatabase },
    { createTripCoreV2Repository },
    { tripCoreSha256Hex },
    { hasImportOriginal, readImportOriginal, retainImportOriginal },
  ] = await Promise.all([
    import("@/data/auth/authRepository"),
    import("@/data/db/database"),
    import("@/data/repositories/tripCoreV2Repository"),
    import("@/data/repositories/tripCoreSha256"),
    import("@/data/files/importOriginalFileStore"),
  ]);
  const repository = createTripCoreV2Repository(
    await readInitializedDatabase(),
    requireAdoptedUserId,
    tripCoreSha256Hex,
  );
  const context = await repository.captureContext(tripId);
  if (context.generation !== generation) return null;
  const choices = await repository.readItemDocumentLinkChoices(context, itemId);
  if (!choices) return null;
  const accepted = choices.candidates.filter(({ sha256, byteCount }) =>
    hasImportOriginal(context.accountId, sha256, byteCount),
  );
  type Accepted = (typeof accepted)[number];
  type Local = Omit<Accepted, "revision"> & { revision: number | null; captureId: string };
  const candidates: (Accepted | Local)[] = [...accepted];
  const originals = choices.canAddOriginal
    ? await import("@/data/operations/defaultImportDocuments")
      .then(module => module.getDefaultImportDocumentsRepository())
      .catch(() => null)
    : null;
  if (originals) {
    const existing = new Set(choices.acceptedDocumentIds);
    const eligible = new Map(choices.candidates.map(candidate => [candidate.id, candidate]));
    const seen = new Set(accepted.map(({ id }) => id));
    const local: Local[] = [];
    let before: { recordedAt: string; captureId: string } | undefined;
    try {
      do {
        const page = await originals.list(context, "TRIP", { limit: 100, before });
        for (const row of page) {
          const mediaType = row.declaredContentType ?? "application/octet-stream";
          if (!row.localAvailable || !row.sha256 || !row.byteCount ||
              row.byteCount > CAPTURE_LIMITS.binaryBytes ||
              (row.kind !== "FILE" && row.kind !== "IMAGE") ||
              (mediaType !== "application/octet-stream" && !canAttachMedia(mediaType, true))) continue;
          const id = localImportDocumentId(context.accountId, context.tripId, row.sha256);
          const candidate = eligible.get(id);
          if (seen.has(id) || (existing.has(id) && !candidate) ||
              (candidate && candidate.byteCount !== row.byteCount)) continue;
          seen.add(id);
          local.push(candidate
            ? { ...candidate, captureId: row.captureId }
            : {
                id, captureId: row.captureId, revision: null,
                title: row.originalFilename?.trim() || mediaType,
                recordedAt: row.recordedAt, mediaType, sha256: row.sha256, byteCount: row.byteCount,
              });
        }
        const tail = page.length === 100 ? page[page.length - 1] : undefined;
        before = tail ? { recordedAt: tail.recordedAt, captureId: tail.captureId } : undefined;
      } while (before);
      candidates.push(...local);
    } catch {
      // The optional local directory must not hide qualified Core, Files or Photos choices.
    }
  }
  await assertAccountRequestContext(context, requireAdoptedUserId);
  const itemPredecessor = choices.itemPredecessor ?? expectedItemPredecessor;
  const itemBase = {
    itemRevision: choices.itemRevision,
    ...(itemPredecessor ? { itemPredecessor } : {}),
  };
  async function queueOriginal(
    bytes: Uint8Array, sha256: string, filename: string | null | undefined,
    pdfAllowed: boolean, isCurrent: () => boolean,
    existing?: Pick<Accepted, "revision" | "mediaType">,
  ) {
    const { inspectImportOriginalMedia } = await import("@/native/importOriginalPreview");
    if (!isCurrent()) return false;
    const mediaType = await inspectImportOriginalMedia(bytes);
    if (!isCurrent()) return false;
    if (!mediaType || !canAttachMedia(mediaType, pdfAllowed) ||
        (existing && existing.mediaType !== mediaType))
      throw Error("CORE_DOCUMENT_ORIGINAL_TYPE_UNAVAILABLE");
    await assertAccountRequestContext(context, requireAdoptedUserId);
    if (!isCurrent()) return false;
    await retainImportOriginal(context.accountId, sha256, bytes);
    if (!isCurrent()) return false;
    await repository.enqueueItemDocumentLink(
      context, itemId, localImportDocumentId(context.accountId, context.tripId, sha256),
      existing ? { ...itemBase, documentRevision: existing.revision } : itemBase,
      isCurrent, existing ? undefined : {
        title: filename?.replace(/[\\/\x00-\x1f]/g, "_").trim().slice(0, 200) || mediaType,
        mediaType, sha256, byteCount: bytes.length,
      },
    );
    return true;
  }
  return {
    ...choices,
    ...itemBase,
    candidates,
    async addOriginal(source: ItemOriginalSource, isCurrent: () => boolean) {
      if (!choices.canAddOriginal || !isCurrent()) return false;
      const [
        { pickCaptureMaterial },
        { pickLeasedCapturePhoto },
        { openCaptureUriReader },
        { readCapturePayload },
        { Directory, File, Paths },
      ] = await Promise.all([
        import("@/native/capturePicker"),
        import("@/native/captureFileLease"),
        import("@/native/captureUriReader"),
        import("@/data/files/capturePayloadReader"),
        import("expo-file-system"),
      ]);
      await assertAccountRequestContext(context, requireAdoptedUserId);
      if (!isCurrent()) return false;
      const asset = source === "photos"
        ? await pickLeasedCapturePhoto(isCurrent)
        : (await pickCaptureMaterial("files", isCurrent, true, true))[0];
      if (!asset?.temporaryUri) return false;
      try {
        if (!isCurrent()) return false;
        const payload = await readCapturePayload(
          source === "files" ? "FILE" : "IMAGE",
          { reader: await openCaptureUriReader(asset.temporaryUri) },
          tripCoreSha256Hex,
        );
        if (!isCurrent()) return false;
        return await queueOriginal(
          payload.bytes, payload.sha256, asset.name, source === "files", isCurrent,
        );
      } finally {
        asset.release?.();
        // Files selection uses the owning DocumentPicker cache copy; the Photos library URI is untouched.
        if (source === "files") {
          try {
            const file = new File(asset.temporaryUri);
            const pickerCache = new Directory(Paths.cache, "DocumentPicker");
            if (file.parentDirectory.uri === pickerCache.uri && file.exists) file.delete();
          } catch { /* The system cache remains eligible for eviction. */ }
        }
      }
    },
    async save(document: (typeof candidates)[number], isCurrent: () => boolean) {
      const candidate = candidates.find(({ id, revision }) =>
        id === document.id && revision === document.revision,
      );
      if (!candidate || !isCurrent()) throw Error("CORE_DOCUMENT_LINK_UNAVAILABLE");
      if ("captureId" in candidate) {
        if (!originals) throw Error("CORE_DOCUMENT_LINK_UNAVAILABLE");
        const { document: original, bytes } = await originals.original(context, "TRIP", candidate.captureId);
        if (original.sha256 !== candidate.sha256 || original.byteCount !== candidate.byteCount ||
            bytes.length !== candidate.byteCount || !isCurrent())
          throw Error("CORE_DOCUMENT_LINK_UNAVAILABLE");
        const existing = candidate.revision === null ? undefined : {
          revision: candidate.revision, mediaType: candidate.mediaType,
        };
        if (!await queueOriginal(bytes, candidate.sha256, original.originalFilename, true, isCurrent, existing))
          throw Error("CORE_DOCUMENT_LINK_UNAVAILABLE");
        return;
      }
      if (!await readImportOriginal(context.accountId, candidate.sha256, candidate.byteCount) || !isCurrent())
        throw Error("CORE_DOCUMENT_LINK_UNAVAILABLE");
      return repository.enqueueItemDocumentLink(context, itemId, candidate.id, {
        ...itemBase,
        documentRevision: candidate.revision,
      }, isCurrent);
    },
  };
}
