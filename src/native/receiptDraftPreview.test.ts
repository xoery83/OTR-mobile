import { beforeEach, expect, it, vi } from "vitest";
import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import { previewReceiptDraftPdf, previewSavedLedgerReceiptPdf } from "./receiptDraftPreview";

const mocked = vi.hoisted(() => ({
  bridge: {
    previewDraft: vi.fn(() => true),
    previewScopedDraft: vi.fn(() => true),
    previewNamedScopedDraft: vi.fn(() => true),
    closeScopedDraft: vi.fn(),
  },
  ledgerListeners: new Set<(event: {
    generation: number;
    journeyIds: string[];
    discoveryChanged?: boolean;
  }) => void>(),
}));

vi.mock("expo", () => ({ requireNativeModule: () => mocked.bridge }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
vi.mock("@/data/operations/ledgerActivity", () => ({
  subscribeLedgerOperationalSyncCompletion: (listener: Parameters<typeof mocked.ledgerListeners.add>[0]) => {
    mocked.ledgerListeners.add(listener);
    return () => mocked.ledgerListeners.delete(listener);
  },
}));

const uri = "file:///test/ledger-receipts/receipt.pdf";

beforeEach(() => {
  advanceAccountGeneration();
  mocked.ledgerListeners.clear();
  vi.clearAllMocks();
});

it("closes once for the matching Journey invalidation and releases both subscriptions", () => {
  const generation = getAccountGeneration();
  const close = previewSavedLedgerReceiptPdf(uri, "trip-a", generation);
  const notify = (journeyIds: string[], discoveryChanged: boolean, eventGeneration = generation) =>
    mocked.ledgerListeners.forEach((listener) =>
      listener({ journeyIds, discoveryChanged, generation: eventGeneration }));
  expect(mocked.bridge.previewScopedDraft).toHaveBeenCalledExactlyOnceWith(
    uri, "00000000-0000-4000-8000-000000000001",
  );
  notify(["trip-b"], true);
  notify(["trip-a"], false);
  notify(["trip-a"], true, generation - 1);
  expect(mocked.bridge.closeScopedDraft).not.toHaveBeenCalled();

  notify(["trip-a"], true);
  close?.();
  advanceAccountGeneration();
  expect(mocked.bridge.closeScopedDraft).toHaveBeenCalledExactlyOnceWith(
    "00000000-0000-4000-8000-000000000001",
  );
  expect(mocked.ledgerListeners.size).toBe(0);
});

it("closes a saved receipt at Account change and keeps unsaved drafts on the existing path", () => {
  const generation = getAccountGeneration();
  previewReceiptDraftPdf(uri);
  expect(mocked.bridge.previewDraft).toHaveBeenCalledExactlyOnceWith(uri);
  expect(previewSavedLedgerReceiptPdf(uri, "trip-a", generation - 1)).toBeUndefined();
  expect(mocked.bridge.previewScopedDraft).not.toHaveBeenCalled();

  previewSavedLedgerReceiptPdf(uri, "trip-a", generation);
  advanceAccountGeneration();
  expect(mocked.bridge.closeScopedDraft).toHaveBeenCalledTimes(1);
  expect(mocked.ledgerListeners.size).toBe(0);
});

it("passes the visible original filename without changing the PDF URL or scope token", () => {
  const close = previewSavedLedgerReceiptPdf(
    uri, "trip-a", getAccountGeneration(), "  23-shared-original.pdf  ",
  );
  const token = "00000000-0000-4000-8000-000000000001";
  expect(mocked.bridge.previewNamedScopedDraft).toHaveBeenCalledExactlyOnceWith(
    uri, token, "23-shared-original.pdf",
  );
  expect(mocked.bridge.previewScopedDraft).not.toHaveBeenCalled();
  advanceAccountGeneration();
  close?.();
  expect(mocked.bridge.closeScopedDraft).toHaveBeenCalledExactlyOnceWith(token);
});
