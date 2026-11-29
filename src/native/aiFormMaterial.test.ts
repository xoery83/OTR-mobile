import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { formRequest } from "@/domain/intelligence/aiFormContracts";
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

it.each(["P2", "P3", "P4", "P5"] as const)(
  "encodes the current %s TYPE_SCOPED fixture through the normal request contract",
  async (family) => {
    const root = new URL(
      "../../docs/ops/lane-c-s14-r22-r23-20261125/r22-fixtures/",
      import.meta.url,
    );
    const manifest = JSON.parse(readFileSync(new URL("MANIFEST.json", root), "utf8")) as {
      inputs: {
        family: string;
        file: string;
        bytes: number;
        sha256: string;
        mediaType: "text/plain" | "application/pdf" | "image/png";
      }[];
    };
    const fixture = manifest.inputs.find((input) => input.family === family)!;
    const bytes = readFileSync(new URL(fixture.file, root));
    expect(bytes.length).toBe(fixture.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(fixture.sha256);
    const before = Uint8Array.from(bytes);
    const title = fixture.file.split("/").at(-1)!;
    const rasterCalls = raster.mock.calls.length;
    const materials =
      fixture.mediaType === "text/plain"
        ? [{ id: "text", kind: "TEXT", label: title, text: bytes.toString("utf8") }]
        : await aiFormFileMaterials(
            { title, mediaType: fixture.mediaType, bytes },
            "",
            5,
          );
    const request = formRequest.parse({
      version: "otr.form-assist/1",
      requestId: `fixture-${family}`,
      formId: "current-form",
      family,
      binding: { mode: "CREATE" },
      materials,
    });
    expect(request.materials).toHaveLength(1);
    const encoded = request.materials[0];
    if (encoded.kind === "TEXT") expect(encoded.text).toBe(bytes.toString("utf8").trim());
    else expect(Buffer.from(encoded.data, "base64")).toEqual(bytes);
    expect(Uint8Array.from(bytes)).toEqual(before);
    expect(raster.mock.calls.length).toBe(rasterCalls);
  },
);
