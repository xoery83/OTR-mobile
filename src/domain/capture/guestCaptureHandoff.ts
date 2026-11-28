import { z } from "zod";
import { coreHash, coreUuid } from "@/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { localCaptureSchema, captureIdSchema, CAPTURE_LIMITS } from "./localCapture";
import {
  submissionRequestSchema,
  inputDeclarationSchema,
  inputFactsSchema,
  canonicalSubmission,
} from "./captureSubmission";

const sourceInput = inputDeclarationSchema.safeExtend({
  ...inputFactsSchema.shape,
  continuedIn: z.array(z.strictObject({ jobId: coreUuid, inputId: coreUuid })),
  continuesFromJobId: coreUuid.nullable(),
});
export const guestCaptureHandoffSchema = z.strictObject({
  schemaId: z.literal("otr.auth.guest-capture-handoff/1"),
  sourceGuestLocalId: coreUuid,
  sourceGeneration: z.number().int().nonnegative().safe(),
  sourceSqliteVersion: z.number().int().positive().safe(),
  registryQualificationSha256: coreHash,
  adoptionId: coreUuid,
  targetAccountId: coreUuid,
  inventorySha256: coreHash,
  serverProjectionSha256: coreHash,
  trips: z.array(z.strictObject({ sourceTripId: coreUuid, destinationTripId: coreUuid })),
  payloads: z.array(
    z.strictObject({
      sourcePayloadId: captureIdSchema,
      destinationPayloadId: captureIdSchema,
      sha256: coreHash,
      byteCount: z.number().int().positive().max(10485760),
      reuseDestination: z.boolean(),
    }),
  ),
  captures: z.array(
    z.strictObject({
      source: localCaptureSchema,
      destination: localCaptureSchema,
      sourceMetadataSha256: coreHash,
      destinationMetadataSha256: coreHash,
      destinationInitialRevision: z.literal(1),
    }),
  ),
  batches: z.array(
    z.strictObject({
      source: submissionRequestSchema,
      destination: submissionRequestSchema,
      sourceRequestSha256: coreHash,
      destinationRequestSha256: coreHash,
      sourceManifestSha256: coreHash,
      destinationManifestSha256: coreHash,
    }),
  ),
  inputs: z.array(
    z.strictObject({
      sourceBatchId: coreUuid,
      destinationBatchId: coreUuid,
      source: sourceInput,
      destinationDeclaration: inputDeclarationSchema,
      sourceDeclarationSha256: coreHash,
      destinationDeclarationSha256: coreHash,
      destinationInitialRevision: z.literal(1),
      destinationFinalRevision: z.union([z.literal(1), z.literal(2)]),
      destinationCaptureId: captureIdSchema.nullable(),
      destinationPayloadId: captureIdSchema.nullable(),
      destinationAcceptedCaptureRevision: z.literal(1).nullable(),
      destinationAcceptedAt: z.iso.datetime().nullable(),
    }),
  ),
  prospectiveDocuments: z.array(
    z.strictObject({
      sourceCaptureId: captureIdSchema,
      destinationCaptureId: captureIdSchema.nullable(),
      destinationTripId: coreUuid,
      sha256: coreHash,
      destinationDocumentId: coreUuid,
    }),
  ),
  // shortcut: only ready custody is restorable here, add each recovery codec at its owning qualification.
  retainedRecovery: z.array(z.never()).length(0),
});
export type GuestCaptureHandoff = z.infer<typeof guestCaptureHandoffSchema>;
export const captureHandoffJson = (value: unknown) => canonicalCoreJson(value as Json);
function fail(): never {
  throw Error("GUEST_CAPTURE_MANIFEST_BINDING");
}

export async function validateGuestCaptureHandoff(
  raw: unknown,
  hash: (bytes: Uint8Array) => Promise<string>,
) {
  const m = guestCaptureHandoffSchema.parse(raw);
  if (m.sourceGuestLocalId === m.targetAccountId) fail();
  const digest = (text: string) => hash(new TextEncoder().encode(text));
  const same = (a: unknown, b: unknown) =>
    captureHandoffJson(a) === captureHandoffJson(b);
  function unique(values: string[]) {
    if (new Set(values).size !== values.length) fail();
  }
  unique(m.trips.map((v) => v.sourceTripId));
  unique(m.trips.map((v) => v.destinationTripId));
  const trip = (id: string | null) => {
    if (id === null) return null;
    const mapped = m.trips.find((v) => v.sourceTripId === id);
    if (!mapped) return fail();
    return mapped.destinationTripId;
  };
  if (
    m.captures.length > CAPTURE_LIMITS.accountRows ||
    m.payloads.reduce((total, p) => total + p.byteCount, 0) > CAPTURE_LIMITS.accountBytes
  )
    fail();
  unique(m.payloads.map((p) => p.sourcePayloadId));
  unique(m.captures.map((p) => p.source.id));
  unique(m.captures.map((p) => p.destination.id));
  unique(m.batches.map((p) => p.source.batchId));
  unique(m.inputs.map((p) => p.source.id));
  unique(
    m.inputs.flatMap((p) => (p.destinationCaptureId ? [p.destinationCaptureId] : [])),
  );
  unique(
    m.batches.flatMap((b) => [
      b.source.batchId,
      b.source.jobId,
      b.source.submissionKey,
      b.source.context.id,
      ...b.source.inputs.flatMap((i) => [i.id, i.itemKey]),
    ]),
  );
  for (const p of m.payloads) {
    const duplicates = m.payloads.filter(
      (v) => v.destinationPayloadId === p.destinationPayloadId,
    );
    if (
      duplicates.some(
        (v) =>
          v.sha256 !== p.sha256 ||
          v.byteCount !== p.byteCount ||
          v.reuseDestination !== p.reuseDestination,
      )
    )
      fail();
    if (!m.captures.some((c) => c.source.payloadId === p.sourcePayloadId)) fail();
  }
  for (const c of m.captures) {
    const p = m.payloads.find((v) => v.sourcePayloadId === c.source.payloadId);
    if (
      !p ||
      c.source.accountId !== m.sourceGuestLocalId ||
      c.destination.accountId !== m.targetAccountId ||
      c.source.id !== c.destination.id ||
      c.destination.payloadId !== p.destinationPayloadId ||
      c.source.sha256 !== p.sha256 ||
      c.source.byteCount !== p.byteCount ||
      c.destination.tripId !== trip(c.source.tripId) ||
      c.destination.revision !== (c.destination.tripId === null ? 1 : 2) ||
      !same(
        {
          ...c.source,
          accountId: m.targetAccountId,
          payloadId: p.destinationPayloadId,
          tripId: c.destination.tripId,
          revision: c.destination.revision,
        },
        c.destination,
      ) ||
      (await digest(captureHandoffJson(c.source))) !== c.sourceMetadataSha256 ||
      (await digest(captureHandoffJson(c.destination))) !== c.destinationMetadataSha256
    )
      fail();
  }
  const earlier = new Set<string>();
  for (const b of m.batches) {
    const s = b.source,
      d = b.destination;
    if (
      s.accountId !== m.sourceGuestLocalId ||
      d.accountId !== m.targetAccountId ||
      !same(
        {
          ...s,
          accountId: m.targetAccountId,
          context: {
            ...s.context,
            accountId: m.targetAccountId,
            tripPrior:
              s.context.tripPrior === null
                ? null
                : {
                    ...s.context.tripPrior,
                    id: trip(s.context.tripPrior.id),
                  },
          },
        },
        d,
      ) ||
      (await digest(canonicalSubmission(s))) !== b.sourceRequestSha256 ||
      (await digest(canonicalSubmission(d))) !== b.destinationRequestSha256 ||
      (await digest(JSON.stringify(s.inputs))) !== b.sourceManifestSha256 ||
      (await digest(JSON.stringify(d.inputs))) !== b.destinationManifestSha256
    )
      fail();
    for (const [index, declaration] of s.inputs.entries()) {
      const i = m.inputs.find((v) => v.source.id === declaration.id);
      if (
        !i ||
        i.sourceBatchId !== s.batchId ||
        i.destinationBatchId !== d.batchId ||
        !same(inputDeclarationSchema.strip().parse(i.source), declaration) ||
        !same(i.destinationDeclaration, d.inputs[index]) ||
        (await digest(JSON.stringify(declaration))) !== i.sourceDeclarationSha256 ||
        (await digest(JSON.stringify(i.destinationDeclaration))) !==
          i.destinationDeclarationSha256
      )
        fail();
      inputFactsSchema.strip().parse(i.source);
      if (i.source.state === "ACCEPTED") {
        const c = m.captures.find((v) => v.source.id === i.source.captureId);
        if (
          i.destinationFinalRevision !== 2 ||
          i.destinationAcceptedCaptureRevision !== 1 ||
          i.source.acceptedAt !== i.destinationAcceptedAt ||
          !c ||
          c.destination.id !== i.destinationCaptureId ||
          c.destination.payloadId !== i.destinationPayloadId ||
          i.source.payloadId !== c.source.payloadId ||
          i.source.captureRevision! > c.source.revision ||
          i.source.contentSha256 !== c.source.sha256 ||
          i.source.contentByteCount !== c.source.byteCount ||
          declaration.kind !== c.source.kind ||
          declaration.originalFilename !== c.source.originalFilename ||
          declaration.declaredContentType !== c.source.declaredContentType
        )
          fail();
      } else {
        const initial =
          i.source.state === "PENDING" &&
          i.source.pendingReason === "READ" &&
          i.source.contentSha256 === null &&
          i.source.revision === 1;
        if (
          i.destinationFinalRevision !== (initial ? 1 : 2) ||
          i.destinationCaptureId !== null ||
          i.destinationPayloadId !== null ||
          i.destinationAcceptedCaptureRevision !== null ||
          i.destinationAcceptedAt !== null
        )
          fail();
      }
      if (declaration.continuesFromInputId !== null) {
        if (!earlier.has(declaration.continuesFromInputId)) fail();
        const predecessor = m.inputs.find(
          (v) => v.source.id === declaration.continuesFromInputId,
        );
        const header = m.batches.find(
          (v) => v.source.batchId === predecessor?.sourceBatchId,
        );
        if (
          !predecessor ||
          !header ||
          i.source.continuesFromJobId !== header.source.jobId ||
          !predecessor.source.continuedIn.some(
            (v) => v.inputId === i.source.id && v.jobId === s.jobId,
          )
        )
          fail();
      } else if (i.source.continuesFromJobId !== null) fail();
    }
    s.inputs.forEach((i) => earlier.add(i.id));
  }
  if (m.inputs.length !== m.batches.reduce((n, b) => n + b.source.inputs.length, 0))
    fail();
  for (const i of m.inputs)
    for (const next of i.source.continuedIn) {
      const successor = m.inputs.find((v) => v.source.id === next.inputId);
      const header = m.batches.find((v) => v.source.batchId === successor?.sourceBatchId);
      if (
        !successor ||
        !header ||
        header.source.jobId !== next.jobId ||
        successor.source.continuesFromInputId !== i.source.id
      )
        fail();
    }
  unique(m.prospectiveDocuments.map((v) => v.sourceCaptureId));
  for (const doc of m.prospectiveDocuments) {
    const c = m.captures.find((v) => v.source.id === doc.sourceCaptureId);
    if (
      !c ||
      doc.destinationCaptureId !== c.destination.id ||
      doc.destinationTripId !== c.destination.tripId ||
      doc.sha256 !== c.destination.sha256 ||
      doc.destinationDocumentId !==
        localImportDocumentId(m.targetAccountId, doc.destinationTripId, doc.sha256)
    )
      fail();
  }
  if (
    m.captures.some(
      (c) =>
        c.destination.tripId !== null &&
        !m.prospectiveDocuments.some((v) => v.sourceCaptureId === c.source.id),
    )
  )
    fail();
  return m;
}
