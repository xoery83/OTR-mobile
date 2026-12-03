import { requireNativeModule } from "expo";
import { randomUUID } from "expo-crypto";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import type { ImportDocument } from "@/data/repositories/importDocumentsRepository";

type Preview = {
  importOriginalPreviewContractVersion?: number;
  previewImportOriginal(
    bytes: Uint8Array,
    token: string,
    displayName: string,
  ): Promise<void>;
  closeImportOriginal(token: string): Promise<void>;
};
function previewBridge() {
  const native = requireNativeModule<Preview>("ReceiptOcr");
  if (
    typeof native.previewImportOriginal !== "function" ||
    typeof native.closeImportOriginal !== "function" ||
    native.importOriginalPreviewContractVersion !== 2
  )
    throw Error("IMPORT_PREVIEW_UNAVAILABLE");
  return native;
}
export function isImportOriginalPreviewAvailable() {
  try {
    previewBridge();
    return true;
  } catch {
    return false;
  }
}
// Check the same format as Quick Look before a newly picked original becomes durable.
export async function inspectImportOriginalMedia(bytes: Uint8Array): Promise<string | null> {
  const native = requireNativeModule<{
    inspectImportOriginalMedia?: (original: Uint8Array) => Promise<string | null>;
  }>("ReceiptOcr");
  if (typeof native.inspectImportOriginalMedia !== "function")
    throw Error("IMPORT_ORIGINAL_VALIDATION_UNAVAILABLE");
  return native.inspectImportOriginalMedia(bytes);
}

// Called only with the repository's scoped, verified original, never a caller-provided URI.
export async function previewImportOriginal(
  original: {
    document: Pick<ImportDocument, "sha256" | "byteCount" | "originalFilename">;
    bytes: Uint8Array;
  },
  isCurrent: () => boolean,
  displayName = original.document.originalFilename ?? "",
): Promise<void> {
  if (!isCurrent()) return;
  const { bytes, document } = original;
  if (
    !bytes.length ||
    bytes.length > 50 * 1024 * 1024 ||
    bytesToHex(sha256(bytes)) !== document.sha256 ||
    bytes.length !== document.byteCount
  )
    throw Error("IMPORT_ORIGINAL_INTEGRITY");
  const native = previewBridge();
  const token = randomUUID();
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void native.closeImportOriginal(token).catch(() => {});
  };
  const unsubscribe = subscribeAccountGeneration(close);
  const timer = setInterval(() => {
    if (!isCurrent()) close();
  }, 100);
  try {
    if (!isCurrent()) return;
    await native.previewImportOriginal(new Uint8Array(bytes), token, displayName);
  } finally {
    clearInterval(timer);
    unsubscribe();
  }
}

// Explicit export reuses the verified original; temporary sharing bytes are always removed.
export async function shareImportOriginal(
  original: {
    document: Pick<ImportDocument, "sha256" | "byteCount" | "originalFilename">;
    bytes: Uint8Array;
  },
  isCurrent: () => boolean,
  displayName = original.document.originalFilename,
) {
  const { bytes, document } = original;
  if (!isCurrent()) return;
  if (
    !bytes.length ||
    bytes.length > 50 * 1024 * 1024 ||
    bytes.length !== document.byteCount ||
    bytesToHex(sha256(bytes)) !== document.sha256
  )
    throw Error("IMPORT_ORIGINAL_INTEGRITY");
  const [{ File, Directory, Paths }, sharing] = await Promise.all([
    import("expo-file-system"),
    import("expo-sharing"),
  ]);
  if (!isCurrent() || !(await sharing.isAvailableAsync()))
    throw Error("IMPORT_PREVIEW_UNAVAILABLE");
  const directory = new Directory(Paths.cache, `document-export-${randomUUID()}`);
  const name = (
    displayName && ![".", ".."].includes(displayName)
      ? displayName
      : "original"
  ).replace(/[/\\\x00-\x1f]/g, "_");
  const file = new File(directory, name);
  try {
    directory.create({ intermediates: true });
    if (!isCurrent()) return;
    file.write(bytes);
    if (isCurrent()) await sharing.shareAsync(file.uri);
  } finally {
    if (file.exists) file.delete();
    if (directory.exists) directory.delete();
  }
}
