import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { coreCanRead } from "@/domain/trip/tripCoreV2Mutation";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { readLocalManualSnapshotWithinTransaction } from "./tripLocalManualReadRepository";
import type { CoreDatabase } from "./tripCoreV2Repository";
import { tripCoreSha256Hex } from "./tripCoreSha256";

export type ManualFormOriginal = {
  title: string;
  mediaType:
    | "text/plain"
    | "application/pdf"
    | "image/png"
    | "image/jpeg"
    | "image/gif"
    | "image/webp";
  bytes: Uint8Array;
};

export async function linkManualFormOriginals(
  database: CoreDatabase,
  scope: AccountRequestContext,
  itemId: string,
  originals: readonly ManualFormOriginal[],
) {
  const { retainImportOriginal } = await import("../files/importOriginalFileStore");
  for (const { title, mediaType, bytes } of originals) {
    const sha256 = await tripCoreSha256Hex(bytes);
    await retainImportOriginal(scope.accountId, sha256, bytes);
    await database.runAsync(
      `INSERT INTO manual_form_item_documents
       (account_id,trip_id,item_id,sha256,title,media_type,byte_count) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(account_id,trip_id,item_id,sha256) DO NOTHING`,
      scope.accountId,
      scope.tripId,
      itemId,
      sha256,
      title,
      mediaType,
      bytes.length,
    );
  }
}

export async function readManualFormDocuments(
  tripId: string,
  itemId: string,
  generation: number,
) {
  const [
    { readInitializedDatabase },
    { requireActiveUserId },
    { createTripCoreV2Repository },
    { hasImportOriginal },
  ] = await Promise.all([
    import("../db/database"),
    import("../auth/authRepository"),
    import("./tripCoreV2Repository"),
    import("../files/importOriginalFileStore"),
  ]);
  const database = await readInitializedDatabase();
  const core = createTripCoreV2Repository(
    database,
    requireActiveUserId,
    tripCoreSha256Hex,
  );
  const scope = await core.captureContext(tripId);
  if (scope.generation !== generation) throw Error("DOCUMENT_SCOPE_CHANGED");
  const list = () =>
    withAccountApplyGate(async () => {
      let rows: {
        sha256: string;
        title: string;
        media_type: ManualFormOriginal["mediaType"];
        byte_count: number;
      }[] = [];
      await database.withTransactionAsync(async () => {
        const candidates = await database.getAllAsync<(typeof rows)[number]>(
          "SELECT sha256,title,media_type,byte_count FROM manual_form_item_documents WHERE account_id=? AND trip_id=? AND item_id=? ORDER BY title,sha256",
          scope.accountId,
          tripId,
          itemId,
        );
        if (!candidates.length) return;
        const accepted = await core.readAcceptedSnapshotWithinTransaction(scope);
        const snapshot = await readLocalManualSnapshotWithinTransaction(database, requireActiveUserId, core, scope, accepted);
        const item = snapshot?.graph.itinerary_events.find((row) => row.id === itemId);
        if (
          !snapshot ||
          !item ||
          item.hidden_at ||
          !coreCanRead(snapshot.graph, snapshot.actor, "ITEM", item)
        )
          return;
        const unlinked = new Set(accepted?.graph.trip_item_document_links.flatMap(link =>
          link.trip_id === tripId && link.item_id === itemId && link.active === false ? [link.document_id] : [],
        ));
        // An accepted unlink wins over the historical local form association. The bytes stay local.
        rows = candidates.filter(({ sha256 }) => !unlinked.has(localImportDocumentId(scope.accountId, tripId, sha256)));
      });
      await assertAccountRequestContext(scope, requireActiveUserId);
      return rows.map(({ sha256, title, media_type, byte_count }) => ({
        id: localImportDocumentId(scope.accountId, tripId, sha256),
        sha256,
        title,
        originalFilename: title,
        mediaType: media_type,
        byteCount: byte_count,
        localAvailable: hasImportOriginal(scope.accountId, sha256, byte_count),
      }));
    });
  return {
    list,
    async original(id: string) {
      const document = (await list()).find((entry) => entry.id === id);
      if (!document) return null;
      const { readImportOriginal } = await import("../files/importOriginalFileStore");
      const bytes = await readImportOriginal(
        scope.accountId,
        document.sha256,
        document.byteCount,
      );
      return bytes && (await list()).some((entry) => entry.id === id)
        ? { document, bytes }
        : null;
    },
  };
}
