export async function readItemDocumentLinkPicker(tripId: string, itemId: string, generation: number) {
  const [
    { requireAdoptedUserId },
    { readInitializedDatabase },
    { createTripCoreV2Repository },
    { tripCoreSha256Hex },
    { hasImportOriginal, readImportOriginal },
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
  return {
    ...choices,
    candidates,
    async save(document: (typeof candidates)[number], isCurrent: () => boolean) {
      const candidate = candidates.find(({ id, revision }) =>
        id === document.id && revision === document.revision,
      );
      if (!candidate || !isCurrent() ||
          !await readImportOriginal(context.accountId, candidate.sha256, candidate.byteCount) ||
          !isCurrent())
        throw Error("CORE_DOCUMENT_LINK_UNAVAILABLE");
      return repository.enqueueItemDocumentLink(context, itemId, candidate.id, {
        itemRevision: choices.itemRevision,
        documentRevision: candidate.revision,
      }, isCurrent);
    },
  };
}
