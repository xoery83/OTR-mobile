import { getDocumentAsync } from "expo-document-picker";
import { File } from "expo-file-system";
import { requireNativeModule } from "expo";
import { z } from "zod";
import type { AiMaterial } from "@/domain/intelligence/aiFormContracts";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";

const mediaTypes = z.enum([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export async function pickAiFormOriginal(): Promise<ManualFormOriginal | undefined> {
  const selection = await getDocumentAsync({
    type: [...mediaTypes.options],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (selection.canceled) return;
  const asset = selection.assets[0];
  const file = new File(asset.uri);
  try {
    const extension = asset.name.split(".").at(-1)?.toLowerCase();
    const known = {
      pdf: "application/pdf",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      webp: "image/webp",
    };
    const mediaType = mediaTypes.parse(
      mediaTypes.safeParse(asset.mimeType).data ?? known[extension as keyof typeof known],
    );
    const limit = mediaType === "application/pdf" ? 10 : 12;
    if (!file.size || file.size > limit * 1024 * 1024) throw Error("AI_FORM_INPUT_LIMIT");
    return { title: asset.name.slice(0, 255), mediaType, bytes: await file.bytes() };
  } finally {
    if (file.exists) file.delete();
  }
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
