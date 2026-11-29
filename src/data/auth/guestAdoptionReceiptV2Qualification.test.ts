import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { fixture, seal } from "../../../backend/src/guestAdoptionCompositePlan.fixture";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import type { GuestP1DraftSnapshot } from "@/domain/auth/guestP1Draft";
import { mapGuestAdoptionCommandIdentity, mapGuestAdoptionP1EditorIdentity } from "@/domain/auth/guestAdoptionIdentityMapping";
import { validateCoreCommand } from "@/domain/trip/tripCoreV2Commands";
import { guestAdoptionReceiptSchema } from "@/domain/auth/guestAdoptionReceipt";
import { guestAdoptionStatusResultSchema } from "@/domain/auth/guestAdoptionStatus";
import { guestAdoptionReceiptV2Schema, validateGuestAdoptionReceiptV2 } from "@/domain/auth/guestAdoptionReceiptV2";
import { qualifyGuestAdoptionReceiptV2ForRecovery } from "./guestAdoptionReceiptV2Qualification";

const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
async function sample() {
  const f = fixture(); await f.source();
  const expected = { contractVersion: 2 as const, adoptionId: f.grant.adoptionId,
    sourceGuestLocalId: f.grant.sourceGuestLocalId, targetAccountId: f.user.id, inventorySha256: f.grant.inventorySha256 };
  const { sourceTablesSha256: _tables, capabilityVersion: _capability, ...records } = f.body;
  const projection = seal({ ...records, schemaId: "otr.auth.guest-trip-p1-source/2",
    capabilityVersion: "otr.auth.guest-trip-p1-partition/1", coverage: "SERVER_TRIP_PERSON_P1_ONLY",
    targetAccountId: expected.targetAccountId, adoptionId: expected.adoptionId,
    inventorySha256: expected.inventorySha256, sqliteVersion: 83, registrySha256: "c".repeat(64) });
  const { contractVersion: _version, ...binding } = expected;
  const manifest = seal({ syntheticOnly: "not-a-real-Capture-manifest" });
  const partition = seal({ schemaId: "otr.auth.guest-adoption-partition/1", ...binding,
    serverProjection: projection, captureManifest: manifest });
  const prepared = { schemaId: "otr.auth.guest-adoption-recovery/4", sourceKind: "GUEST", checkpoint: "PREPARED",
    ...binding, partition, source: projection, tripIds: [f.body.trips[0].create.tripId], drafts: [] };
  const checkpoint = seal(prepared), owner = randomUUID(), original = f.body.trips[0];
  const mapped = mapGuestAdoptionCommandIdentity(validateCoreCommand(original.coreIntents[0].command),
    new Map([[original.creator.personId, owner]]));
  const body = { ...expected, schemaId: "otr.auth.guest-adoption-receipt/2", receiptId: randomUUID(),
    grantId: f.grant.grantId, policyVersion: "synthetic-unmounted-v2", recordedAt: "2026-11-25T00:00:00Z",
    outcome: "PUBLISHED", preparationSha256: checkpoint.sha256, planSha256: "e".repeat(64), executionSha256: "d".repeat(64),
    trips: [{ tripId: original.create.tripId, createOperationId: original.create.operationId,
      sourceCreatorPersonId: original.creator.personId, ownerPersonId: owner,
      personMappings: [{ sourcePersonId: original.creator.personId, targetPersonId: owner }], ledgerSnapshotSha256: "f".repeat(64),
      operations: [{ queueId: original.create.operationId, operationId: original.create.operationId, kind: "TRIP_CREATE",
        owningReceiptSha256: "a".repeat(64), domainReceiptId: null, sourceIntentSha256: null, mappedIntentSha256: null },
      { queueId: mapped.operationId, operationId: mapped.operationId, kind: "CORE", owningReceiptSha256: "b".repeat(64),
        domainReceiptId: randomUUID(), sourceIntentSha256: original.coreIntents[0].sha256,
        mappedIntentSha256: await coreHashValue("otr-trip-core-intent-v2", mapped, hash) }] }] };
  const sign = async () => ({ ...body, receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", body as Json, hash) });
  const receipt = await sign();
  const status = { ...expected, status: "PUBLISHED", nextAction: "READ_PUBLICATION_RECEIPT",
    receipt: { receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 } };
  // Pre-fixed synthetic proofs: do not grant actual registry, whole-partition or server authority.
  const ports = {
    assertCurrent: vi.fn(async () => {}),
    qualifyPartition: vi.fn(async () => ({ ...binding, serverProjectionSha256: projection.sha256,
      manifestSha256: manifest.sha256, tripIds: prepared.tripIds })),
    qualifyRegistry: vi.fn(async () => ({ ...binding, sqliteVersion: 83,
      registrySha256: "c".repeat(64), projectionSha256: projection.sha256 })),
    readAuthenticatedPublication: vi.fn(async () => ({ status, receipt })),
  };
  const run = (input: unknown = receipt) => qualifyGuestAdoptionReceiptV2ForRecovery(input, checkpoint, expected, "e".repeat(64), hash, ports);
  return { f, expected, body, sign, receipt, status, ports, checkpoint, prepared, run };
}

it("qualifies original v2 Trip/Person/P1 coverage against the original partition/plan and normal-reader evidence only", async () => {
  const s = await sample(), before = canonicalCoreJson(s.checkpoint);
  const result = await s.run();
  expect(result).toMatchObject({ authority: "NONE", nextAction: "VERIFY_PUBLISHED_READBACK",
    publication: { ...s.expected, receiptId: s.receipt.receiptId, preparationSha256: s.checkpoint.sha256 } });
  expect(s.ports.readAuthenticatedPublication).toHaveBeenCalledWith({ ...s.expected,
    receiptId: s.receipt.receiptId, receiptSha256: s.receipt.receiptSha256 });
  expect(canonicalCoreJson(s.checkpoint)).toBe(before);
  expect(await s.run()).toEqual(result); // Read-only replay of the original evidence, no dispatch API.
});

it.each(["qualifyPartition", "qualifyRegistry", "readAuthenticatedPublication"] as const)("fails closed without %s", async port => {
  const s = await sample();
  await expect(qualifyGuestAdoptionReceiptV2ForRecovery(s.receipt, s.checkpoint, s.expected, "e".repeat(64), hash,
    { ...s.ports, [port]: undefined })).rejects.toThrow("OWNING_PORT_CLOSED");
});

it.each(["target", "preparation", "plan", "source-intent", "mapped-intent", "missing-operation"])(
  "rejects a re-hashed but unrelated original receipt: %s", async field => {
    const s = await sample();
    if (field === "target") s.body.targetAccountId = randomUUID();
    if (field === "preparation") s.body.preparationSha256 = "1".repeat(64);
    if (field === "plan") s.body.planSha256 = "1".repeat(64);
    if (field === "source-intent") s.body.trips[0].operations[1].sourceIntentSha256 = "1".repeat(64);
    if (field === "mapped-intent") s.body.trips[0].operations[1].mappedIntentSha256 = "1".repeat(64);
    if (field === "missing-operation") s.body.trips[0].operations.pop();
    await expect(s.run(await s.sign())).rejects.toThrow();
    expect(s.ports.readAuthenticatedPublication).not.toHaveBeenCalled();
  },
);

it.each(["IN_PROGRESS", "NOT_FOUND", "CANCELLED", "v1", "wrong-account", "wrong-pointer", "different-receipt"])(
  "does not promote uncertain or foreign authenticated reader evidence: %s", async field => {
    const s = await sample();
    let read: { status: unknown; receipt: unknown } = { status: s.status, receipt: s.receipt };
    if (field === "IN_PROGRESS" || field === "NOT_FOUND") read.status = { ...s.expected, status: field, nextAction: "QUERY_SERVER_STATUS" };
    if (field === "CANCELLED") read.status = { ...s.status, status: "CANCELLED", nextAction: "READ_CANCELLATION_RECEIPT" };
    if (field === "v1") read.status = { ...s.status, contractVersion: 1 };
    if (field === "wrong-account") read.status = { ...s.status, targetAccountId: randomUUID() };
    if (field === "wrong-pointer") read.status = { ...s.status, receipt: { ...s.status.receipt, receiptId: randomUUID() } };
    if (field === "different-receipt") { s.body.receiptId = randomUUID(); read.receipt = await s.sign(); }
    s.ports.readAuthenticatedPublication.mockResolvedValue(read as never);
    await expect(s.run()).rejects.toThrow();
  },
);

it.each(["partition", "registry", "publication"])("fences Account switch after awaited %s", async stage => {
  const s = await sample(); let current = true;
  s.ports.assertCurrent.mockImplementation(async () => { if (!current) throw Error("ACCOUNT_CHANGED"); });
  const port = stage === "partition" ? s.ports.qualifyPartition : stage === "registry" ? s.ports.qualifyRegistry : s.ports.readAuthenticatedPublication;
  const original = port.getMockImplementation()!;
  port.mockImplementationOnce((async () => { const value = await original(); current = false; return value; }) as never);
  await expect(s.run()).rejects.toThrow("ACCOUNT_CHANGED");
});

it("does not mix v1 envelopes or hash domains with v2", async () => {
  const s = await sample();
  expect(guestAdoptionReceiptSchema.safeParse(s.receipt).success).toBe(false);
  expect(guestAdoptionStatusResultSchema.safeParse(s.status).success).toBe(false);
  for (const version of [{ contractVersion: 1 }, { schemaId: "otr.auth.guest-adoption-receipt/1" }])
    expect(guestAdoptionReceiptV2Schema.safeParse({ ...s.receipt, ...version }).success).toBe(false);
  await expect(validateGuestAdoptionReceiptV2({ ...s.receipt,
    receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v1", s.body as Json, hash) }, s.expected, hash)).rejects.toThrow("HASH_MISMATCH");
});

it("snapshots caller evidence before any awaited operation", async () => {
  const s = await sample(), original = structuredClone(s.receipt);
  s.ports.assertCurrent.mockImplementationOnce(async () => {
    s.receipt.trips[0].operations.pop(); s.expected.targetAccountId = randomUUID();
    s.checkpoint.canonicalText = "corrupt";
  });
  s.ports.readAuthenticatedPublication.mockResolvedValue({ receipt: original, status: { ...s.status } });
  expect((await s.run()).receipt).toEqual(original);
});

it("compares a retained SELF draft with the accepted target Person rather than the old Guest Person", async () => {
  const s = await sample();
  const { receipt } = await s.run();
  if (receipt.outcome !== "PUBLISHED") throw Error("TEST_EXPECTED_PUBLICATION");
  const trip = receipt.trips[0];
  const snapshot = p1Edit(trip.tripId, {
    mode: "SELF", people: [], selfPersonId: trip.sourceCreatorPersonId,
  });
  const before = structuredClone(snapshot);
  const accepted = { ...snapshot.initialFields, participation: {
    ...snapshot.initialFields.participation, selfPersonId: trip.ownerPersonId,
  } };
  expect(snapshot.initialFields).not.toEqual(accepted);
  const restored = mapGuestAdoptionP1EditorIdentity(snapshot, receipt);
  expect(restored.initialFields).toEqual(accepted);
  expect(restored.fields).toEqual({ ...accepted, title: snapshot.fields.title });
  expect(restored.itemId).toBe(snapshot.itemId);
  expect(snapshot).toEqual(before);
  expect(() => mapGuestAdoptionP1EditorIdentity({ ...snapshot, tripId: randomUUID() }, receipt))
    .toThrow("GUEST_ADOPTION_IDENTITY_PERSON_MISMATCH");
});

it("reorders mapped selected members by target ID and preserves the draft on missing mapping", async () => {
  const s = await sample();
  const { receipt } = await s.run();
  if (receipt.outcome !== "PUBLISHED") throw Error("TEST_EXPECTED_PUBLICATION");
  const [a, b] = [randomUUID(), randomUUID()].sort();
  const [firstTarget, secondTarget] = [randomUUID(), randomUUID()].sort();
  const trip = receipt.trips[0];
  const owner = trip.personMappings[0];
  const snapshot = p1Edit(trip.tripId, {
    mode: "SELECTED_MEMBERS", people: [a, b], selfPersonId: null,
  });
  // Exercise ordering when the published target IDs reverse the source order.
  const mapped = {
    ...receipt,
    trips: [{ ...trip, personMappings: [
      owner, { sourcePersonId: a, targetPersonId: secondTarget },
      { sourcePersonId: b, targetPersonId: firstTarget },
    ] }],
  };
  expect(mapGuestAdoptionP1EditorIdentity(snapshot, mapped).initialFields.participation.people)
    .toEqual([firstTarget, secondTarget]);
  const before = structuredClone(snapshot);
  expect(() => mapGuestAdoptionP1EditorIdentity(snapshot, receipt))
    .toThrow("GUEST_ADOPTION_IDENTITY_PERSON_MISMATCH");
  expect(snapshot).toEqual(before);
});

function p1Edit(tripId: string, participation: GuestP1DraftSnapshot["fields"]["participation"]): GuestP1DraftSnapshot {
  const initialFields = {
    title: "Original title", startDate: "2026-12-01", startTime: null, endDate: null,
    endTime: null, location: null, description: null, participation,
  };
  return {
    schemaId: "otr.auth.guest-p1-draft/1", tripId, itemId: randomUUID(), mode: "EDIT",
    initialFields, fields: { ...initialFields, title: "Edited title" }, firstAttempt: null,
    placeSelection: null,
  };
}
