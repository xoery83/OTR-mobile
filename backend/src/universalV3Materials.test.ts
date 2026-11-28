import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { projectUniversalV3Candidates } from "./universalV3Materials";
const files = [0, 1, 2].map(() => ({
  fileId: randomUUID(),
  documentId: randomUUID(),
  mediaType: "text/plain" as const,
  length: 10,
  sha256: "a".repeat(64),
}));
const manifest = {
  version: "otr.import.local-first/1" as const,
  tripId: randomUUID(),
  mode: "UNIVERSAL" as const,
  files,
};
it("preserves precise one-to-many, many-to-one and many-to-many input bindings", () => {
  const rows = projectUniversalV3Candidates(
    {
      items: [
        {
          kind: "P1",
          subtype: "ACTIVITY",
          fields: { "activity.name": "Museum" },
          inputs: [0],
        },
        {
          kind: "P3",
          subtype: "ACCOMMODATION",
          fields: { "property.name": "Hotel" },
          inputs: [0, 1, 1],
        },
        {
          kind: "P6",
          subtype: "ACTIVITY",
          fields: { "activity.name": "Concert" },
          inputs: [1, 2],
        },
      ],
    },
    manifest,
  );
  expect(rows.map((row) => row.documentIds)).toEqual([
    [files[0].documentId],
    [files[0].documentId, files[1].documentId],
    [files[1].documentId, files[2].documentId],
  ]);
});
it("retains no candidates for abstention and rejects invalid source membership", () => {
  expect(projectUniversalV3Candidates({ items: [] }, manifest)).toEqual([]);
  expect(
    projectUniversalV3Candidates(
      {
        items: [
          {
            kind: "P1",
            subtype: "ACTIVITY",
            fields: { title: "Unknown document" },
            inputs: [3],
          },
        ],
      },
      manifest,
    ),
  ).toEqual([]);
});

it("keeps evidenced mixed-material items even when an optional field is unsupported", () => {
  const mixed = {
    ...manifest,
    files: files.map((file, index) => ({
      ...file,
      mediaType: (["text/plain", "image/png", "application/pdf"] as const)[index],
    })),
  };
  const result = projectUniversalV3Candidates(
    {
      items: [
        {
          kind: "P1",
          subtype: "ACTIVITY",
          inputs: [0, 1],
          fields: {
            "activity.name": "Museum",
            "activity.date": "2026-12-10",
            "invented.optional": "discard",
          },
        },
        {
          kind: "P3",
          subtype: "ACCOMMODATION",
          inputs: [2],
          fields: { "property.name": "Hotel" },
        },
        {
          kind: "P6",
          subtype: "ACTIVITY",
          inputs: [1],
          fields: { "invented.optional": "discard" },
        },
      ],
    },
    mixed,
  );
  expect(result).toEqual([
    {
      kind: "P1",
      subtype: "ACTIVITY",
      documentIds: [files[0].documentId, files[1].documentId],
      fields: { "activity.name": "Museum", "activity.date": "2026-12-10" },
    },
    {
      kind: "P3",
      subtype: "ACCOMMODATION",
      documentIds: [files[2].documentId],
      fields: { "property.name": "Hotel" },
    },
  ]);
});
