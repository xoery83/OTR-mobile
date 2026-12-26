import { requireActiveUserId, requireAdoptedUserId } from "../auth/authRepository";
import { openDatabase } from "../db/database";
import {
  captureStorageDependencies,
  getDefaultLocalCaptureInboxRepository,
} from "../repositories/defaultLocalCaptureInboxRepository";
import {
  createImportDocumentsLocalWriter,
  createImportDocumentsRepository,
} from "../repositories/importDocumentsRepository";

import type { AccountRequestContext } from "../auth/accountRequestContext";
import {
  admitsPersonalTransfer,
  nativePersonalTransfers,
} from "../sync/documentUploadQueue";
import { getAccountGeneration } from "../auth/accountGeneration";
async function personalRepository() {
  if (process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX !== "1") return;
  const [
    { createPersonalDocumentRepository },
    { createPersonalDocumentTransport },
    { createTripDocumentOriginalTransport },
    { documentCacheFiles },
  ] = await Promise.all([
    import("../repositories/personalDocumentRepository"),
    import("../api/personalDocumentTransport"),
    import("../api/tripDocumentOriginalTransport"),
    import("../files/documentCacheFiles"),
  ]);
  return createPersonalDocumentRepository(await openDatabase(), {
    files: documentCacheFiles,
    enabled: admitsPersonalTransfer,
    account: requireAdoptedUserId,
    directory: createPersonalDocumentTransport(requireAdoptedUserId),
    download: (actor, doc) =>
      createTripDocumentOriginalTransport(requireAdoptedUserId).readInbox(actor, doc),
  });
}
export async function refreshPersonalDocuments(scope: AccountRequestContext) {
  if (!admitsPersonalTransfer(scope)) return false;
  return (await personalRepository())?.refresh(scope) ?? false;
}
export function observePersonalDocuments(
  scope: AccountRequestContext,
  changed: () => void,
) {
  if (!admitsPersonalTransfer(scope)) return () => {};
  let active = true;
  const update = () => {
    if (!active || getAccountGeneration() !== scope.generation) return;
    void refreshPersonalDocuments(scope)
      .then((updated) => {
        if (active && updated && getAccountGeneration() === scope.generation) changed();
      })
      .catch(() => undefined);
  };
  update();
  const timer = setInterval(update, 30000);
  return () => {
    active = false;
    clearInterval(timer);
  };
}
export async function savePrivateInboxCopy(scope: AccountRequestContext, id: string) {
  if (!admitsPersonalTransfer(scope)) throw Error("UPLOAD_CLOSED");
  const queue = await nativePersonalTransfers(
    scope,
    () => scope.generation === getAccountGeneration(),
  );
  await queue.enqueue(id);
  void queue
    .wake()
    .then(() => refreshPersonalDocuments(scope))
    .catch(() => undefined);
}
export async function getDefaultImportDocumentsRepository() {
  return createImportDocumentsRepository(
    await openDatabase(),
    requireActiveUserId,
    await getDefaultLocalCaptureInboxRepository(),
    await personalRepository(),
  );
}

export async function getDefaultImportDocumentsLocalWriter() {
  return createImportDocumentsLocalWriter(
    await openDatabase(),
    requireActiveUserId,
    captureStorageDependencies,
  );
}
