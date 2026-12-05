import { assertAccountRequestContext } from "@/data/auth/accountRequestContext";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";

export type ItemOriginalSource = "photos" | "files";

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
  const candidates = choices.candidates.filter(({ sha256, byteCount }) =>
    hasImportOriginal(context.accountId, sha256, byteCount),
  );
  const itemPredecessor = choices.itemPredecessor ?? expectedItemPredecessor;
  const itemBase = {
    itemRevision: choices.itemRevision,
    ...(itemPredecessor ? { itemPredecessor } : {}),
  };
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
        const { inspectImportOriginalMedia } = await import("@/native/importOriginalPreview");
        if (!isCurrent()) return false;
        const mediaType = await inspectImportOriginalMedia(payload.bytes);
        if (!isCurrent()) return false;
        if (
          mediaType !== "image/jpeg" && mediaType !== "image/png" &&
          mediaType !== "image/heic" && mediaType !== "image/heif" &&
          (mediaType !== "application/pdf" || source !== "files")
        ) throw Error("CORE_DOCUMENT_ORIGINAL_TYPE_UNAVAILABLE");
        await assertAccountRequestContext(context, requireAdoptedUserId);
        if (!isCurrent()) return false;
        await retainImportOriginal(context.accountId, payload.sha256, payload.bytes);
        if (!isCurrent()) return false;
        await repository.enqueueItemDocumentLink(
          context,
          itemId,
          localImportDocumentId(context.accountId, context.tripId, payload.sha256),
          itemBase,
          isCurrent,
          {
            title: asset.name?.replace(/[\\/\x00-\x1f]/g, "_").trim().slice(0, 200) || mediaType,
            mediaType,
            sha256: payload.sha256,
            byteCount: payload.byteCount,
          },
        );
        return true;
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
      if (!candidate || !isCurrent() ||
          !await readImportOriginal(context.accountId, candidate.sha256, candidate.byteCount) ||
          !isCurrent())
        throw Error("CORE_DOCUMENT_LINK_UNAVAILABLE");
      return repository.enqueueItemDocumentLink(context, itemId, candidate.id, {
        ...itemBase,
        documentRevision: candidate.revision,
      }, isCurrent);
    },
  };
}
