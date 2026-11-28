import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, expect, it } from "vitest";
import { guestCaptureRecoveryFixture, cleanupGuestCaptureFixture } from "./__fixtures__/guestCaptureRecoverySqlite";
import { openGuestCaptureRecoveryCase, type RecoveryCase } from "./__fixtures__/guestCaptureRecoveryCase";
import { migrations } from "../db/migrations";
import { canonicalGuestCapture, guestCaptureDigest } from "./guestCapturePartition";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { mapGuestAdoptionCommandIdentity } from "@/domain/auth/guestAdoptionIdentityMapping";
import { validateCoreCommand } from "@/domain/trip/tripCoreV2Commands";
import type { Json } from "@/domain/trip/tripCoreV2Json";

const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const opened: { close(): void }[] = [];
afterEach(() => { opened.splice(0).forEach(o => o.close()); cleanupGuestCaptureFixture(); });

async function sample() {
  const f = await guestCaptureRecoveryFixture();
  const sourcePath = join(f.directory, "source.sqlite");
  const source = new DatabaseSync(sourcePath);
  source.exec("PRAGMA foreign_keys=ON");
  for (const migration of migrations) source.exec(migration.sql);
  for (const p of f.manifest.payloads) source.prepare(
    "INSERT INTO local_capture_payloads(account_id,id,byte_count,sha256,bytes) VALUES(?,?,CAST(? AS INTEGER),?,?)",
  ).run(f.mapped.sourceGuestLocalId, p.sourcePayloadId, p.byteCount, p.sha256, f.bytes.get(p.sourcePayloadId)!);
  for (const c of f.manifest.captures) {
    const s = c.source;
    source.prepare(`INSERT INTO local_capture_inbox(account_id,id,payload_id,kind,original_filename,declared_content_type,created_at,trip_id,state,revision)
      VALUES(?,?,?,?,?,?,?,?,?,1)`).run(s.accountId, s.id, s.payloadId, s.kind, s.originalFilename, s.declaredContentType, s.createdAt, s.tripId, s.state);
    // Build the pinned source rev7 through the actual identity/revision triggers.
    for (let revision = 2; revision <= s.revision; revision++) source.prepare(
      "UPDATE local_capture_inbox SET trip_id=?,state=?,revision=revision+1 WHERE account_id=? AND id=?",
    ).run(revision % 2 ? s.tripId : null, revision % 2 ? "ASSIGNED" : "INBOX", s.accountId, s.id);
  }
  source.close();
  // Non-executable source recovery material is retained byte-for-byte, not silently migrated or discarded.
  const draftPath = join(f.directory, "source-original-draft.json");
  writeFileSync(draftPath, canonicalGuestCapture({ accountId: f.mapped.sourceGuestLocalId,
    operationId: randomUUID(), unsubmitted: " 原始草稿 Å ", pendingIntent: "NOT_SUBMITTED" }));
  const beforeSource = await hash(readFileSync(sourcePath)), beforeDraft = readFileSync(draftPath, "utf8");
  const original = f.core.body.trips[0], ownerPersonId = randomUUID();
  const mappedCommand = mapGuestAdoptionCommandIdentity(validateCoreCommand(original.coreIntents[0].command),
    new Map([[original.creator.personId, ownerPersonId]]));
  const expected = { contractVersion: 2, adoptionId: f.mapped.adoptionId,
    sourceGuestLocalId: f.mapped.sourceGuestLocalId, targetAccountId: f.mapped.targetAccountId,
    inventorySha256: f.preparation.inventorySha256 };
  const receiptBody = { ...expected, schemaId: "otr.auth.guest-adoption-receipt/2", receiptId: randomUUID(),
    grantId: randomUUID(), policyVersion: "ISOLATED_PUBLICATION_ONLY", recordedAt: "2026-11-29T00:00:00Z", outcome: "PUBLISHED",
    preparationSha256: f.mapped.preparationSha256, planSha256: f.mapped.planSha256, executionSha256: "e".repeat(64),
    trips: [{ tripId: original.create.tripId, createOperationId: original.create.operationId,
      sourceCreatorPersonId: original.creator.personId, ownerPersonId,
      personMappings: [{ sourcePersonId: original.creator.personId, targetPersonId: ownerPersonId }],
      ledgerSnapshotSha256: "f".repeat(64), operations: [
        { queueId: original.create.operationId, operationId: original.create.operationId, kind: "TRIP_CREATE",
          owningReceiptSha256: "1".repeat(64), domainReceiptId: null, sourceIntentSha256: null, mappedIntentSha256: null },
        { queueId: mappedCommand.operationId, operationId: mappedCommand.operationId, kind: "CORE",
          owningReceiptSha256: "2".repeat(64), domainReceiptId: randomUUID(), sourceIntentSha256: original.coreIntents[0].sha256,
          mappedIntentSha256: await coreHashValue("otr-trip-core-intent-v2", mappedCommand, hash) },
      ] }] };
  const receipt = { ...receiptBody, receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", receiptBody as Json, hash) };
  const data: RecoveryCase = { sourcePath, targetPath: f.targetPath, checkpointRoot: join(f.directory, "checkpoints"),
    preparation: f.preparation, receipt, planSha256: receipt.planSha256,
    status: { ...expected, status: "PUBLISHED", nextAction: "READ_PUBLICATION_RECEIPT",
      receipt: { receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 } } };
  const casePath = join(f.directory, "case.json");
  writeFileSync(casePath, JSON.stringify(data));
  const connect = async (options: Parameters<typeof openGuestCaptureRecoveryCase>[1] = {}) => {
    const o = await openGuestCaptureRecoveryCase(data, options); opened.push(o); return o;
  };
  const checkpointFile = (name: string) => join(data.checkpointRoot, f.mapped.adoptionId, `${name}.json`);
  async function unchangedSource() {
    expect(await hash(readFileSync(sourcePath))).toBe(beforeSource);
    expect(readFileSync(draftPath, "utf8")).toBe(beforeDraft);
  }
  function child() {
    return JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "scripts/auth/guest-capture-recovery-isolated-child.ts", casePath], {
      cwd: process.cwd(), env: { ...process.env, OTR_SYNTHETIC_RECOVERY_CHILD: "1" }, encoding: "utf8", timeout: 30000,
    })) as { pid: number; status: string; writes: number; checkpointWrites: number; restored: { receiptId: string; receiptSha256: string } };
  }
  return { f, data, receipt, connect, checkpointFile, unchangedSource, child, beforeSource,
    draftSha256: await hash(new TextEncoder().encode(beforeDraft)) };
}

it("restores nonempty TEXT/PDF/PNG, original IDs, raw bytes and batch associations; an actual new process only reads the completed result", async () => {
  const s = await sample(), o = await s.connect();
  await o.owner.prepare(s.data.preparation);
  const first = o.owner.resume(), duplicate = o.owner.resume(); expect(first).toBe(duplicate);
  const result = await first;
  expect(result).toMatchObject({ status: "LOCAL_READY", authority: "NONE", sourceRetained: true,
    restored: { receiptId: s.receipt.receiptId, receiptSha256: s.receipt.receiptSha256 } });
  const rows = o.target.prepare(`SELECT c.id,c.payload_id,c.trip_id,c.revision,p.bytes,p.sha256 FROM local_capture_inbox c
    JOIN local_capture_payloads p ON p.account_id=c.account_id AND p.id=c.payload_id WHERE c.account_id=?`).all(s.f.mapped.targetAccountId);
  expect(rows).toHaveLength(3);
  for (const c of s.f.manifest.captures) {
    const row = rows.find(r => r.id === c.source.id)!;
    expect(row.payload_id).toBe(c.source.payloadId); expect(row.trip_id).toBe(c.destination.tripId); expect(row.revision).toBe(2);
    expect(Uint8Array.from(row.bytes as Uint8Array)).toEqual(Uint8Array.from(s.f.bytes.get(c.source.payloadId)!));
    expect(row.sha256).toBe(c.source.sha256);
  }
  expect(o.target.prepare("SELECT count(*) n FROM capture_submission_inputs WHERE row_revision=2 AND accepted_capture_revision=1").get()?.n).toBe(3);
  expect(o.target.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  expect(o.target.prepare("SELECT batch_id FROM capture_submission_batches").get()?.batch_id).toBe(s.f.manifest.batches[0].source.batchId);
  const cold = s.child();
  expect(cold.pid).not.toBe(process.pid); expect(cold.status).toBe("LOCAL_READY");
  expect(cold.writes).toBe(0); expect(cold.checkpointWrites).toBe(0); expect(cold.restored).toEqual(result.restored);
  expect(o.publicationReads).toBe(2); // Before target writes, then before completion: no inner duplicate fetches.
  expect(o.sourceReads).toBe(6); // Transaction plus independent readback, once each for three materials.
  const before = { publication: o.publicationReads, source: o.sourceReads, writes: o.writes };
  await o.owner.resume();
  expect(o.publicationReads - before.publication).toBe(1);
  expect(o.sourceReads - before.source).toBe(3); expect(o.writes).toBe(before.writes);
  await s.unchangedSource();
  if (process.env.OTR_AUTH_RECOVERY_EVIDENCE) writeFileSync(process.env.OTR_AUTH_RECOVERY_EVIDENCE, JSON.stringify({
    scope: "ISOLATED_REAL_SQLITE_AND_NEW_PROCESS_WITH_SYNTHETIC_AUTHORITY", main: "9d2751dda116a7e223eb7a21a643d198bff30b6c",
    sourceGuestLocalId: s.f.mapped.sourceGuestLocalId, targetAccountId: s.f.mapped.targetAccountId,
    adoptionId: s.f.mapped.adoptionId, receiptId: s.receipt.receiptId, receiptSha256: s.receipt.receiptSha256,
    preparationSha256: s.receipt.preparationSha256, planSha256: s.receipt.planSha256,
    sourceDatabaseSha256: s.beforeSource, sourceDatabaseUnchanged: true, retainedDraftSha256: s.draftSha256,
    sourceDraftUnchanged: true, materials: s.f.manifest.payloads.map(p => ({ id: p.sourcePayloadId, sha256: p.sha256, bytes: p.byteCount })),
    sourceCaptureIds: s.f.manifest.captures.map(c => c.source.id), destinationCaptureIds: rows.map(r => r.id),
    batchId: s.f.manifest.batches[0].source.batchId, inputIds: s.f.manifest.inputs.map(i => i.source.id),
    target: { captures: rows.length, payloads: 3, inputs: 3, batches: 1, syncOperations: 0 },
    process: { parentPid: process.pid, childPid: cold.pid, childWrites: cold.writes, childCheckpointWrites: cold.checkpointWrites },
    producerEnabled: false, hostedCalls: 0, sessionInstall: false, actualServerPublicationVerified: false,
    fullPartitionQualification: "SYNTHETIC_ONLY_NOT_PRODUCT_ELIGIBILITY",
  }, null, 2));
});

it("retains existing P1/Trip draft formats with raw fields, item IDs and Create operation across process recovery", async () => {
  const s = await sample(), tripId = s.f.preparation.tripIds[0];
  const fields = { title: "  未提交 Å  ", startDate: "2026-", startTime: null, endDate: null, endTime: null,
    location: " 原始地点 ", description: " 原始备注 ",
    participation: { mode: "SELF", people: [], selfPersonId: s.f.core.body.trips[0].creator.personId } };
  const newTrip = randomUUID(), operationId = randomUUID();
  const snapshots = [
    { schemaId: "otr.auth.guest-p1-draft/1", tripId, itemId: randomUUID(), mode: "CREATE",
      fields, initialFields: fields, firstAttempt: null, placeSelection: null },
    { schemaId: "otr.auth.guest-trip-draft/1", draftId: randomUUID(), tripId: newTrip, mode: "CREATE",
      value: { operation: { tripId: newTrip, operationId }, name: " 未提交旅行 ", start: "2026-", end: "",
        destinations: [], selfNickname: " 原文 ", knownSelfName: "", travelers: [] } },
  ];
  const drafts = await Promise.all(snapshots.map(async snapshot => {
    const canonicalText = canonicalGuestCapture(snapshot);
    return { id: "itemId" in snapshot ? snapshot.itemId! : snapshot.draftId!, canonicalText,
      sha256: await guestCaptureDigest(canonicalText), bytes: Buffer.byteLength(canonicalText) };
  }));
  s.data.preparation = { ...s.f.preparation, drafts };
  const { receiptSha256: _sha, ...body } = s.receipt;
  body.preparationSha256 = await guestCaptureDigest(canonicalGuestCapture(s.data.preparation));
  const receipt = { ...body, receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", body as Json, hash) };
  s.data.receipt = receipt; s.data.status = { ...s.data.status as object,
    receipt: { receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 } };
  const o = await s.connect(); await o.owner.prepare(s.data.preparation); await o.owner.resume();
  expect((await o.owner.read()).preparation.drafts).toEqual(drafts);
  const raw = JSON.parse(readFileSync(s.checkpointFile("prepared"), "utf8"));
  expect(raw.drafts.map((d: { canonicalText: string }) => JSON.parse(d.canonicalText))).toEqual(snapshots);
  expect(JSON.parse(raw.drafts[1].canonicalText).value.operation.operationId).toBe(operationId);
  // Use the same retained case, not Task01's initial empty-draft child fixture.
  const caseFile = join(s.f.directory, "draft-case.json"); writeFileSync(caseFile, JSON.stringify(s.data));
  const result = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "scripts/auth/guest-capture-recovery-isolated-child.ts", caseFile],
    { cwd: process.cwd(), env: { ...process.env, OTR_SYNTHETIC_RECOVERY_CHILD: "1" }, encoding: "utf8", timeout: 30000 }));
  expect(result.writes).toBe(0); expect(result.checkpointWrites).toBe(0);
  expect(JSON.parse(readFileSync(s.checkpointFile("prepared"), "utf8")).drafts).toEqual(drafts);
  await s.unchangedSource();
});

it.each(["hash", "id", "trip", "duplicate", "pending-attempt"])("rejects invalid existing draft entry without dropping it: %s", async kind => {
  const s = await sample();
  const fields = { title: " 原文 ", startDate: "", startTime: null, endDate: null, endTime: null,
    location: null, description: null, participation: { mode: "SELF", people: [], selfPersonId: s.f.core.body.trips[0].creator.personId } };
  const id = randomUUID();
  const snapshot = { schemaId: "otr.auth.guest-p1-draft/1", tripId: kind === "trip" ? randomUUID() : s.f.preparation.tripIds[0],
    itemId: id, mode: "CREATE", fields, initialFields: fields,
    firstAttempt: kind === "pending-attempt" ? { operationId: randomUUID() } : null, placeSelection: null };
  const canonicalText = canonicalGuestCapture(snapshot);
  const entry = { id: kind === "id" ? randomUUID() : id, canonicalText,
    sha256: kind === "hash" ? "a".repeat(64) : await guestCaptureDigest(canonicalText), bytes: Buffer.byteLength(canonicalText) };
  const o = await s.connect();
  await expect(o.owner.prepare({ ...s.f.preparation, drafts: kind === "duplicate" ? [entry, entry] : [entry] })).rejects.toThrow();
  expect(o.writes).toBe(0); expect(o.checkpointWrites).toBe(0); await s.unchangedSource();
});

it.each([1, 4, 12])("keeps original MAPPED after transactional failure at write %i; a new process resumes the same IDs once", async failAtWrite => {
  const s = await sample(), o = await s.connect({ failAtWrite }); await o.owner.prepare(s.data.preparation);
  const before = readFileSync(s.checkpointFile("prepared"), "utf8");
  await expect(o.owner.resume()).rejects.toThrow("INJECTED_TARGET_WRITE_FAILURE");
  expect(o.target.prepare("SELECT count(*) n FROM local_capture_inbox").get()?.n).toBe(0);
  const mapped = readFileSync(s.checkpointFile("capture-mapped"), "utf8");
  const cold = s.child(); expect(cold.status).toBe("LOCAL_READY"); expect(cold.writes).toBeGreaterThan(0);
  expect(readFileSync(s.checkpointFile("prepared"), "utf8")).toBe(before);
  expect(readFileSync(s.checkpointFile("capture-mapped"), "utf8")).toBe(mapped);
  expect(s.child().writes).toBe(0); await s.unchangedSource();
});

it("recovers a committed target with missing completion marker in another process without inserting again", async () => {
  const s = await sample(), o = await s.connect({ failCompletion: "BEFORE" }); await o.owner.prepare(s.data.preparation);
  await expect(o.owner.resume()).rejects.toThrow("INJECTED_COMPLETION_BEFORE_WRITE");
  expect(o.target.prepare("SELECT count(*) n FROM local_capture_inbox").get()?.n).toBe(3);
  const cold = s.child(); expect(cold.writes).toBe(0); expect(cold.checkpointWrites).toBe(1);
  expect(cold.restored.receiptId).toBe(s.receipt.receiptId); await s.unchangedSource();
});

it("recovers a lost SQLite COMMIT response through the original mapping, never a new operation", async () => {
  const s = await sample(), o = await s.connect({ loseCommitResponse: true }); await o.owner.prepare(s.data.preparation);
  await expect(o.owner.resume()).rejects.toThrow("INJECTED_COMMIT_RESPONSE_LOST");
  expect(o.target.prepare("SELECT count(*) n FROM local_capture_inbox").get()?.n).toBe(3);
  const before = readFileSync(s.checkpointFile("capture-mapped"), "utf8");
  const cold = s.child(); expect(cold.writes).toBe(0); expect(cold.restored.receiptId).toBe(s.receipt.receiptId);
  expect(readFileSync(s.checkpointFile("capture-mapped"), "utf8")).toBe(before);
  await s.unchangedSource();
});

it("reconciles a lost completion-file response by its exact bytes", async () => {
  const s = await sample(), o = await s.connect({ failCompletion: "AFTER" }); await o.owner.prepare(s.data.preparation);
  expect((await o.owner.resume()).status).toBe("LOCAL_READY");
  expect(s.child().checkpointWrites).toBe(0); await s.unchangedSource();
});

it("rejects UNKNOWN publication without target writes and keeps the original checkpoint/source", async () => {
  const s = await sample(); s.data.status = { ...s.data.status as object, status: "IN_PROGRESS", nextAction: "QUERY_SERVER_STATUS" };
  const o = await s.connect(); await o.owner.prepare(s.data.preparation);
  const before = readFileSync(s.checkpointFile("prepared"), "utf8");
  await expect(o.owner.resume()).rejects.toThrow(); expect(o.writes).toBe(0);
  expect(readFileSync(s.checkpointFile("prepared"), "utf8")).toBe(before); await s.unchangedSource();
});

it("rejects wrong Account and a switch while reading original publication", async () => {
  const s = await sample(); await expect(s.connect({ accountId: randomUUID() })).rejects.toThrow("TARGET_MISMATCH");
  let o: Awaited<ReturnType<typeof s.connect>>;
  o = await s.connect({ onPublication: async () => { o.switchAccount(randomUUID()); } });
  await o.owner.prepare(s.data.preparation); await expect(o.owner.resume()).rejects.toThrow();
  expect(o.writes).toBe(0); await s.unchangedSource();
});

it("does not recreate missing target rows after CAPTURE_RESTORED was already acknowledged", async () => {
  const s = await sample(), o = await s.connect(); await o.owner.prepare(s.data.preparation); await o.owner.resume();
  const complete = readFileSync(s.checkpointFile("capture-restored"), "utf8");
  // Simulated disk-loss fixture only. Preserve the old DB; no user data is deleted.
  renameSync(s.data.targetPath, s.data.targetPath + ".original");
  const empty = new DatabaseSync(s.data.targetPath); for (const m of migrations) empty.exec(m.sql); empty.close();
  const cold = await s.connect(); await expect(cold.owner.resume()).rejects.toThrow();
  expect(cold.writes).toBe(0); expect(readFileSync(s.checkpointFile("capture-restored"), "utf8")).toBe(complete);
  await s.unchangedSource();
});

it("fails closed on corrupted source bytes, cancelled history and unsupported retained recovery", async () => {
  const s = await sample(), o = await s.connect({ corruptSource: true }); await o.owner.prepare(s.data.preparation);
  await expect(o.owner.resume()).rejects.toThrow("ORIGINAL_CHANGED"); expect(o.writes).toBe(0);
  writeFileSync(s.checkpointFile("cancelled"), "original-cancellation-do-not-delete");
  await expect(o.owner.resume()).rejects.toThrow("CANCELLATION_RECONCILIATION_REQUIRED");
  expect(o.writes).toBe(0); await s.unchangedSource();
  const other = await sample(), opened = await other.connect();
  const changed = structuredClone(other.f.manifest); (changed.retainedRecovery as unknown[]).push({ unqualified: "pending draft" });
  const manifestText = canonicalGuestCapture(changed);
  const material = { canonicalText: manifestText, sha256: await guestCaptureDigest(manifestText), bytes: Buffer.byteLength(manifestText) };
  const originalPartition = JSON.parse(other.f.preparation.partition.canonicalText);
  const partitionText = canonicalGuestCapture({ ...originalPartition, captureManifest: material });
  await expect(opened.owner.prepare({ ...other.f.preparation, partition: { canonicalText: partitionText,
    sha256: await guestCaptureDigest(partitionText), bytes: Buffer.byteLength(partitionText) } })).rejects.toThrow();
  expect(opened.checkpointWrites).toBe(0); expect(opened.writes).toBe(0); await other.unchangedSource();
});

it("keeps an unrelated Account's same-ID payload and Capture private and unchanged", async () => {
  const s = await sample(), o = await s.connect(), otherAccount = randomUUID(), c = s.f.manifest.captures[0].destination;
  const bytes = new TextEncoder().encode("Other Account private bytes");
  o.target.prepare("INSERT INTO local_capture_payloads VALUES(?,?,CAST(? AS INTEGER),?,?)")
    .run(otherAccount, c.payloadId, bytes.length, await hash(bytes), bytes);
  o.target.prepare(`INSERT INTO local_capture_inbox VALUES(?,?,?,?,?,?,?,NULL,'INBOX',1)`)
    .run(otherAccount, c.id, c.payloadId, c.kind, c.originalFilename, c.declaredContentType, c.createdAt);
  const before = o.target.prepare("SELECT * FROM local_capture_payloads WHERE account_id=?").all(otherAccount);
  await o.owner.prepare(s.data.preparation); await o.owner.resume();
  expect(o.target.prepare("SELECT * FROM local_capture_payloads WHERE account_id=?").all(otherAccount)).toEqual(before);
  expect(o.target.prepare("SELECT count(*) n FROM local_capture_inbox WHERE account_id=?").get(otherAccount)?.n).toBe(1);
  expect(o.target.prepare("SELECT count(*) n FROM local_capture_inbox WHERE account_id=?").get(s.f.mapped.targetAccountId)?.n).toBe(3);
  await s.unchangedSource();
});
