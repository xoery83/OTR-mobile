import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { canonicalCoreJson, type Json } from "./tripCoreV2Json";
import { coreHashValue, makeCoreReadCollection, validateCoreReadCollection, type CoreReadRecord } from "./tripCoreV2Read";

it("preserves Core collection page boundaries and hashes for UTF-8 records", async () => {
  const id = (index: number) =>
    `1f16598f-3d22-43a6-b421-${String(index).padStart(12, "0")}`;
  const actor = id(0);
  const trip = id(1);
  const timestamp = "2026-12-13T00:00:00Z";
  const records: CoreReadRecord[] = Array.from({ length: 270 }, (_, index) => ({
    kind: "INSTRUCTION",
    id: id(index + 4),
    revision: 1,
    body: {
      id: id(index + 4),
      trip_id: trip,
      revision: 1,
      owner_account_id: actor,
      visibility: "GROUP",
      hidden_at: null,
      created_at: timestamp,
      updated_at: timestamp,
      field_state: {},
      event_id: id(3),
      section: "ARRIVAL",
      body: "行".repeat(5000),
      sensitivity: "NORMAL",
      supersedes_id: null,
      source_representation_id: null,
    },
  }));
  const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const { manifest, pages } = await makeCoreReadCollection(records, {
    actorAccountId: actor,
    tripId: trip,
    epoch: id(2),
    revision: 1,
    accessRevision: 1,
    participatingRosterHash: "a".repeat(64),
    actorPersonBindingHash: "b".repeat(64),
    generatedAt: timestamp,
  }, hash);
  const bytes = (value: unknown) => Buffer.byteLength(canonicalCoreJson(value as Json), "utf8");

  expect(pages).toHaveLength(2);
  expect(pages.flatMap((page) => page.records)).toEqual(records);
  expect(bytes(pages[0].records)).toBeLessThanOrEqual(4_000_000);
  expect(bytes([...pages[0].records, pages[1].records[0]])).toBeGreaterThan(4_000_000);
  for (const { pageSha256, ...page } of pages) {
    expect(manifest.pages[page.pageIndex]).toEqual({
      pageIndex: page.pageIndex,
      byteCount: bytes({ ...page, pageSha256 }),
      sha256: await coreHashValue("otr-trip-core-page-v2", page, hash),
    });
  }

  const { manifestSha256: _original, ...unsignedManifest } = manifest;
  const wrongLength = {
    ...unsignedManifest,
    pages: manifest.pages.map((page) => ({ ...page, byteCount: page.byteCount - 1 })),
  };
  await expect(validateCoreReadCollection({
    ...wrongLength,
    manifestSha256: await coreHashValue("otr-trip-core-manifest-v2", wrongLength, hash),
  }, pages, actor, trip, hash)).rejects.toThrow("CORE_READ_HASH_MISMATCH");
});
