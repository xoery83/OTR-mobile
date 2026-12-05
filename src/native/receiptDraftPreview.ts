import { requireNativeModule } from "expo";
import { randomUUID } from "expo-crypto";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";

type ReceiptPreviewBridge = {
  previewDraft(uri: string): boolean;
  previewScopedDraft?(uri: string, token: string): boolean;
  closeScopedDraft?(token: string): void;
};

function readPreviewBridge(uri: string) {
  if (!uri.startsWith("file://")) throw new Error("Local PDF is unavailable.");
  return requireNativeModule<ReceiptPreviewBridge>("ReceiptOcr");
}

export function previewReceiptDraftPdf(uri: string) {
  if (!readPreviewBridge(uri).previewDraft(uri)) throw new Error("Local PDF preview is unavailable.");
}

export function previewSavedLedgerReceiptPdf(uri: string, journeyId: string, generation: number) {
  if (generation !== getAccountGeneration()) return;
  const native = readPreviewBridge(uri);
  if (!native.previewScopedDraft || !native.closeScopedDraft)
    throw new Error("Local PDF preview is unavailable.");
  const token = randomUUID();
  if (!native.previewScopedDraft(uri, token)) throw new Error("Local PDF preview is unavailable.");
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    stopAccount();
    stopJourney();
    try { native.closeScopedDraft?.(token); }
    catch { /* The native bridge may already be disposed during scope teardown. */ }
  };
  const stopAccount = subscribeAccountGeneration(close);
  const stopJourney = subscribeLedgerOperationalSyncCompletion((event) => {
    if (event.generation === generation && event.discoveryChanged && event.journeyIds.includes(journeyId))
      close();
  });
  return close;
}
