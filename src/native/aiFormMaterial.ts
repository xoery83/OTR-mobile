import { getDocumentAsync } from "expo-document-picker";
import { File } from "expo-file-system";
import { requireNativeModule } from "expo";
import { z } from "zod";
import type { AiMaterial } from "@/domain/intelligence/aiFormContracts";
import type { FormScanSource } from "@/features/day-feed/formScanSourceHandoff";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";

const mediaTypes = z.enum([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export async function pickAiFormOriginal(
  source: FormScanSource = "files",
  isCurrent = () => true,
): Promise<ManualFormOriginal | undefined> {
  const selection = source === "files"
    ? await getDocumentAsync({
        type: [...mediaTypes.options],
        copyToCacheDirectory: true,
        multiple: false,
      }).then((result) => result.canceled ? undefined : {
        uri: result.assets[0].uri,
        name: result.assets[0].name,
        type: result.assets[0].mimeType,
      })
    : await import("./capturePicker").then(async ({ pickCaptureMaterial }) => {
        const [photo] = await pickCaptureMaterial(source, isCurrent, false, true);
        return photo?.temporaryUri ? {
          uri: photo.temporaryUri,
          name: photo.name ?? photo.temporaryUri.split("/").at(-1),
          type: photo.typeHint,
        } : undefined;
      });
  if (!selection) return;
  const file = new File(selection.uri);
  try {
    if (!isCurrent()) return;
    const extension = selection.name?.split(".").at(-1)?.toLowerCase();
    const known = {
      pdf: "application/pdf",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      webp: "image/webp",
    };
    const mediaType = mediaTypes.parse(
      mediaTypes.safeParse(selection.type).data ?? known[extension as keyof typeof known],
    );
    const limit = mediaType === "application/pdf" ? 10 : 12;
    if (!file.size || file.size > limit * 1024 * 1024) throw Error("AI_FORM_INPUT_LIMIT");
    const bytes = await file.bytes();
    if (isCurrent()) return { title: selection.name?.slice(0, 255) || file.name, mediaType, bytes };
  } finally {
    if (source === "files" && file.exists) file.delete();
  }
}

export async function previewAiFormOriginal(
  original: ManualFormOriginal,
  isCurrent: () => boolean,
) {
  const { inspectImportOriginalMedia, previewImportOriginal } = await import("./importOriginalPreview");
  if (!isCurrent()) return;
  if (!(await inspectImportOriginalMedia(original.bytes))) throw Error("AI_FORM_FILE_TYPE");
  const { sha256 } = await import("@noble/hashes/sha256");
  const { bytesToHex } = await import("@noble/hashes/utils");
  return previewImportOriginal({
    bytes: original.bytes,
    document: {
      sha256: bytesToHex(sha256(original.bytes)),
      byteCount: original.bytes.length,
      originalFilename: original.title,
    },
  }, isCurrent);
}

export async function aiFormFileMaterials(
  original: ManualFormOriginal,
  pageText: string,
  maxPages: number,
): Promise<AiMaterial[]> {
  const label = original.title;
  const id = "file";
  if (original.mediaType === "text/plain") throw Error("AI_FORM_FILE_TYPE");
  if (original.mediaType === "application/pdf" && pageText.trim()) {
    const values = pageText
      .trim()
      .split(/[,，]/)
      .map((part) => part.trim());
    const pages = [...new Set(values.map(Number))];
    if (
      pages.length > maxPages ||
      values.some((part) => !/^\d{1,5}$/.test(part)) ||
      pages.some((page) => page < 1 || page > 10000)
    )
      throw Error("AI_FORM_PDF_PAGE");
    const bridge = requireNativeModule<{
      rasterizeAiFormPdfPage(bytes: Uint8Array, page: number): Promise<string>;
    }>("ReceiptOcr");
    const results: AiMaterial[] = [];
    for (const page of pages) {
      const data = await bridge.rasterizeAiFormPdfPage(original.bytes, page);
      results.push({
        kind: "PDF_PAGE",
        id: `file-${page}`,
        label,
        mediaType: "image/jpeg",
        page,
        data,
      });
    }
    return results;
  }
  const chunks: string[] = [];
  for (let offset = 0; offset < original.bytes.length; offset += 16384)
    chunks.push(String.fromCharCode(...original.bytes.subarray(offset, offset + 16384)));
  const data = btoa(chunks.join(""));
  return [
    original.mediaType === "application/pdf"
      ? { kind: "PDF", id, label, data }
      : { kind: "IMAGE", id, label, mediaType: original.mediaType, data },
  ];
}
