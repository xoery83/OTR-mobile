export async function readP1DocumentLinkPicker(tripId: string, itemId: string, generation: number) {
  const [
    { requireAdoptedUserId },
    { readInitializedDatabase },
    { createTripCoreV2Repository },
    { tripCoreSha256Hex },
  ] = await Promise.all([
    import("@/data/auth/authRepository"),
    import("@/data/db/database"),
    import("@/data/repositories/tripCoreV2Repository"),
    import("@/data/repositories/tripCoreSha256"),
  ]);
  const repository = createTripCoreV2Repository(
    await readInitializedDatabase(),
    requireAdoptedUserId,
    tripCoreSha256Hex,
  );
  const context = await repository.captureContext(tripId);
  if (context.generation !== generation) return null;
  const choices = await repository.readP1DocumentLinkChoices(context, itemId);
  if (!choices) return null;
  return {
    ...choices,
    save: (document: (typeof choices.candidates)[number]) =>
      repository.enqueueP1DocumentLink(context, itemId, document.id, {
        itemRevision: choices.itemRevision,
        documentRevision: document.revision,
      }),
  };
}
