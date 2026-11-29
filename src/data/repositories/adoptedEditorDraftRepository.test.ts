import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import {
  beginAccountTransition,
  captureAccountScope,
  endAccountTransition,
} from "../auth/accountRequestContext";
import { canonicalGuestCapture, guestCaptureDigest } from "../auth/guestCapturePartition";
import type { GuestRecoveryCheckpoint } from "../auth/guestAdoptionRecovery";
import { createAdoptedEditorDraftRepository } from "./adoptedEditorDraftRepository";

async function seal(value: unknown) {
  const canonicalText = canonicalGuestCapture(value);
  return { canonicalText, sha256: await guestCaptureDigest(canonicalText), bytes: Buffer.byteLength(canonicalText) };
}
async function fixture(inputAccount = randomUUID(), edit = false) {
  const binding = { adoptionId: randomUUID(), sourceGuestLocalId: randomUUID(), targetAccountId: inputAccount };
  const tripId = randomUUID(), newTripId = randomUUID();
  const trip = {
    schemaId: "otr.auth.guest-trip-draft/1", draftId: randomUUID(), tripId: newTripId, mode: "CREATE",
    value: { operation: { operationId: randomUUID(), tripId: newTripId }, name: "  Weekend ",
      start: "2026-", end: "", destinations: [], selfNickname: "", knownSelfName: "", travelers: [] },
  };
  const fields = { title: " Unfinished P1 ", startDate: "2026-", startTime: null, endDate: "",
    endTime: null, location: "Local landmark", description: "typed note",
    participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null } };
  const p1 = {
    schemaId: "otr.auth.guest-p1-draft/1", tripId, itemId: randomUUID(), mode: edit ? "EDIT" : "CREATE",
    fields, initialFields: { ...fields, title: "" }, firstAttempt: null, placeSelection: null,
  };
  const inventorySha256 = "a".repeat(64);
  const serverProjection = await seal({ proof: "fixture source" });
  const captureManifest = await seal({ proof: "fixture manifest" });
  const partition = await seal({
    ...binding, schemaId: "otr.auth.guest-adoption-partition/1", inventorySha256, serverProjection, captureManifest,
  });
  const prepared = await seal({
    ...binding, schemaId: "otr.auth.guest-adoption-recovery/4", sourceKind: "GUEST", checkpoint: "PREPARED",
    inventorySha256, partition, source: serverProjection, tripIds: [tripId],
    drafts: [{ id: trip.draftId, ...await seal(trip) }, { id: p1.itemId, ...await seal(p1) }],
  });
  const mapped = {
    ...binding, schemaId: "otr.auth.guest-capture-checkpoint/1", contractVersion: 2, checkpoint: "CAPTURE_MAPPED",
    receiptSchemaId: "otr.auth.guest-adoption-receipt/2", preparationSha256: prepared.sha256,
    partitionSha256: partition.sha256, manifestSha256: captureManifest.sha256,
    planSha256: "b".repeat(64), receiptId: randomUUID(), receiptSha256: "c".repeat(64),
  };
  const restored = { ...mapped, checkpoint: "CAPTURE_RESTORED", destinationMetadataSha256: "d".repeat(64) };
  const files = new Map<GuestRecoveryCheckpoint, string>([
    ["prepared", prepared.canonicalText], ["capture-mapped", canonicalGuestCapture(mapped)],
    ["capture-restored", canonicalGuestCapture(restored)],
  ]);
  return { binding, trip, p1, restored, files };
}

it("recovers the exact create drafts after reopening storage and fences collision, dismissal, and Account scope", async () => {
  const f = await fixture();
  const other = await fixture(f.binding.targetAccountId);
  const dir = mkdtempSync(join(tmpdir(), "otr-adopted-editor-test-"));
  const dbPath = join(dir, "index.sqlite");
  let db = new DatabaseSync(dbPath);
  try {
    db.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    const account = vi.fn(async () => f.binding.targetAccountId);
    function open() {
      return createAdoptedEditorDraftRepository({
        async getItem(key) {
          return (db.prepare("SELECT value FROM kv WHERE key=?").get(key)?.value as string | undefined) ?? null;
        },
        async setItem(key, value) {
          db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
        },
      }, account, sourceId => {
        const original = sourceId === f.binding.sourceGuestLocalId ? f : other;
        return { async read(id, key) {
          return id === original.binding.adoptionId ? original.files.get(key) ?? null : null;
        } };
      });
    }
    const first = open();
    const lease = await beginAccountTransition();
    try {
      await first.bindDuringInstall(lease, f.binding.targetAccountId, f.restored);
      await first.bindDuringInstall(lease, f.binding.targetAccountId, f.restored);
      await first.bindDuringInstall(lease, f.binding.targetAccountId, other.restored);
    } finally {
      endAccountTransition(lease);
    }
    expect(db.prepare("SELECT count(*) AS count FROM kv").get()?.count).toBe(1);
    expect(db.prepare("SELECT value FROM kv").get()?.value).not.toContain(f.trip.value.name);
    db.close();
    db = new DatabaseSync(dbPath);
    const cold = open(), scope = await captureAccountScope(account);
    const [trip, otherTrip] = await cold.listTripCreates(scope);
    expect(otherTrip.snapshot).toEqual(other.trip);
    const [p1] = await cold.listP1Creates(scope, f.p1.tripId);
    expect(trip.snapshot).toEqual(f.trip);
    await expect(cold.readTripCreate(scope, trip.slot)).resolves.toEqual(f.trip);
    expect(p1.snapshot).toEqual(f.p1);
    expect(await cold.listP1Creates(scope, randomUUID())).toEqual([]);
    await expect(cold.dismiss(scope, { ...trip.slot, sha256: "0".repeat(64) })).rejects.toThrow("SLOT_CHANGED");
    await cold.dismiss(scope, trip.slot);
    await cold.dismiss(scope, trip.slot);
    await expect(cold.readTripCreate(scope, trip.slot)).rejects.toThrow("SLOT_CHANGED");
    db.close();
    db = new DatabaseSync(dbPath);
    expect((await open().listTripCreates(scope)).map(entry => entry.snapshot)).toEqual([other.trip]);
    expect((await open().listP1Creates(scope, f.p1.tripId))[0].snapshot).toEqual(f.p1);
    expect(f.files.has("prepared")).toBe(true);
    account.mockResolvedValue(randomUUID());
    await expect(open().listP1Creates(scope, f.p1.tripId)).rejects.toThrow("Account changed");
    expect(await open().listTripCreates(await captureAccountScope(account))).toEqual([]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["edited", "cancelled", "changed prep"])("fails closed on %s v2 recovery without writing the pointer", async mode => {
  const f = await fixture(randomUUID(), mode === "edited");
  if (mode === "cancelled") f.files.set("cancelled", "{}");
  if (mode === "changed prep") f.files.set("prepared", "{}");
  const setItem = vi.fn();
  const store = createAdoptedEditorDraftRepository({ getItem: vi.fn(), setItem },
    async () => f.binding.targetAccountId, () => ({ async read(_id, key) { return f.files.get(key) ?? null; } }));
  const lease = await beginAccountTransition();
  try {
    await expect(store.bindDuringInstall(lease, f.binding.targetAccountId, f.restored)).rejects.toThrow(
      mode === "edited" ? "EDIT_DRAFT_UNSUPPORTED" : "CHECKPOINT_MISMATCH",
    );
    expect(setItem).not.toHaveBeenCalled();
  } finally {
    endAccountTransition(lease);
  }
});
