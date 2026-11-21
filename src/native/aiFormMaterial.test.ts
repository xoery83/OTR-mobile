import { expect, it, vi } from "vitest";
import { aiFormFileMaterials } from "./aiFormMaterial";

const raster = vi.hoisted(() =>
  vi.fn<(bytes: Uint8Array, page: number) => Promise<string>>(async () => "cGFnZQ=="),
);
vi.mock("expo", () => ({
  requireNativeModule: () => ({ rasterizeAiFormPdfPage: raster }),
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));
vi.mock("expo-file-system", () => ({ File: class {} }));

it("sends the original PDF by default and renders only explicitly chosen pages", async () => {
  const bytes = new Uint8Array([37, 80, 68, 70]);
  const original = {
    title: "Synthetic.pdf",
    mediaType: "application/pdf" as const,
    bytes,
  };
  expect(await aiFormFileMaterials(original, "", 5)).toEqual([
    { id: "file", kind: "PDF", label: original.title, data: "JVBERg==" },
  ]);
  expect(raster).not.toHaveBeenCalled();
  expect(await aiFormFileMaterials(original, "3，1, 3", 4)).toEqual([
    {
      id: "file-3",
      kind: "PDF_PAGE",
      label: original.title,
      page: 3,
      data: "cGFnZQ==",
      mediaType: "image/jpeg",
    },
    {
      id: "file-1",
      kind: "PDF_PAGE",
      label: original.title,
      page: 1,
      data: "cGFnZQ==",
      mediaType: "image/jpeg",
    },
  ]);
  expect(raster.mock.calls).toEqual([
    [bytes, 3],
    [bytes, 1],
  ]);
  await expect(aiFormFileMaterials(original, "1,2", 1)).rejects.toThrow(
    "AI_FORM_PDF_PAGE",
  );
  await expect(aiFormFileMaterials(original, "0", 5)).rejects.toThrow("AI_FORM_PDF_PAGE");
  expect(await aiFormFileMaterials(original, "", 5)).toMatchObject([
    { kind: "PDF", data: "JVBERg==" },
  ]);
});
