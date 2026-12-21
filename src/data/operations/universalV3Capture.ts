import { localImportDocumentId } from "../../domain/trip/universalImportIdentity";
import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import {
  universalV3Manifest,
  universalV3MediaType,
  type UniversalV3Manifest,
} from "../api/universalV3Contracts";
import type { createUniversalImportTransport } from "../api/universalImportTransport";
import type { CaptureJobReadModel } from "../../domain/capture/captureSubmission";
import { getDefaultLocalCaptureInboxRepository } from "../repositories/defaultLocalCaptureInboxRepository";
import {
  readImportOriginal,
  retainImportOriginal,
} from "../files/importOriginalFileStore";

async function readCaptureMaterial(
  context: AccountRequestContext,
  tripPrior: string | undefined,
  input: CaptureJobReadModel["inputs"][number],
  inbox: Awaited<ReturnType<typeof getDefaultLocalCaptureInboxRepository>>,
) {
  if (!input.captureId || input.state !== "ACCEPTED") throw Error("UNIVERSAL_V3_CAPTURE_PENDING");
  const { capture, bytes } = await inbox.getForSourceHandoff(input.captureId);
  if (
    capture.accountId !== context.accountId ||
    (capture.tripId !== context.tripId &&
      !(capture.tripId === null && tripPrior === context.tripId)) ||
    capture.id !== input.captureId ||
    capture.payloadId !== input.payloadId ||
    capture.sha256 !== input.contentSha256 ||
    capture.byteCount !== input.contentByteCount
  )
    throw Error("UNIVERSAL_V3_CAPTURE_SCOPE");
  const mediaType = universalV3MediaType(
    bytes,
    capture.kind === "TEXT" ? "text/plain" : capture.declaredContentType,
  );
  return { capture, bytes, mediaType };
}

// History may validate accepted originals without starting or staging an analysis.
export async function validateLocalFirstCaptureFormats(
  context: AccountRequestContext,
  model: CaptureJobReadModel,
  accountId: () => Promise<string>,
) {
  await assertAccountRequestContext(context, accountId);
  const tripPrior = model.batch.context?.tripPrior?.id;
  if (
    context.accountId !== model.batch.accountId ||
    context.tripId !== (tripPrior ?? model.assignedTripId)
  )
    throw Error("UNIVERSAL_V3_CAPTURE_SCOPE");
  const inbox = await getDefaultLocalCaptureInboxRepository();
  for (const input of model.inputs) {
    await assertAccountRequestContext(context, accountId);
    await readCaptureMaterial(context, tripPrior, input, inbox);
  }
  await assertAccountRequestContext(context, accountId);
}

export async function stageLocalFirstCapture(
  context: AccountRequestContext,
  model: CaptureJobReadModel,
  deps: {
    accountId(): Promise<string>;
    assertCurrent(): void;
    resumeRetained?: boolean;
    transport: Pick<
      ReturnType<typeof createUniversalImportTransport>,
      "startLocalFirst" | "uploadLocalFirst" | "readLocalFirst"
    >;
  },
) {
  const current = async () => {
    deps.assertCurrent();
    await assertAccountRequestContext(context, deps.accountId);
    deps.assertCurrent();
  };
  const tripPrior = model.batch.context?.tripPrior?.id;
  await current();
  if (
    context.accountId !== model.batch.accountId ||
    context.tripId !== (tripPrior ?? model.assignedTripId) ||
    model.inputs.length < 1 ||
    model.inputs.length > 5
  )
    throw Error("UNIVERSAL_V3_CAPTURE_SCOPE");
  if (model.inputs.some((input) => input.state !== "ACCEPTED" || !input.captureId))
    throw Error("UNIVERSAL_V3_CAPTURE_PENDING");
  const analysis = model.batch.batchId;
  const retained = deps.resumeRetained
    ? await deps.transport.readLocalFirst(context, analysis)
    : null;
  await current();
  const missing = retained ? new Set(retained.missingFiles) : null;
  const inputs = missing ? model.inputs.filter(({ id }) => missing.has(id)) : model.inputs;
  if (retained && (
    retained.analysisId !== analysis ||
    retained.missingFiles.some((id) => !inputs.some((input) => input.id === id))
  ))
    throw Error("UNIVERSAL_V3_CAPTURE_SCOPE");
  if (retained && !inputs.length) return retained;

  const inbox = await getDefaultLocalCaptureInboxRepository();
  const files: UniversalV3Manifest["files"] = [];
  for (const input of inputs) {
    const { capture, bytes, mediaType } = await readCaptureMaterial(context, tripPrior, input, inbox);
    await current();
    await retainImportOriginal(context.accountId, capture.sha256, bytes);
    files.push(
      universalV3Manifest.shape.files.element.parse({
        fileId: input.id,
        documentId: localImportDocumentId(
          context.accountId,
          context.tripId,
          capture.sha256,
        ),
        sha256: capture.sha256,
        length: capture.byteCount,
        mediaType,
      }),
    );
  }
  let uploadFiles = files;
  let missingFiles = retained?.missingFiles;
  if (!missingFiles) {
    const requestTimeZone = universalV3Manifest.shape.requestTimeZone.safeParse(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ).data;
    const [input] = model.inputs;
    const relativeDateInputId = requestTimeZone && model.inputs.length === 1 &&
      input.kind === "TEXT" && input.acquisitionSource === "magic_input" && files[0].mediaType === "text/plain"
      ? input.id
      : undefined;
    const manifest = universalV3Manifest.parse({
      version: "otr.import.local-first/1",
      tripId: context.tripId,
      mode: "UNIVERSAL",
      requestTimeZone,
      relativeDateInputId,
      files: files.filter(
        (file, index) =>
          files.findIndex((entry) => entry.documentId === file.documentId) === index,
      ),
    });
    await current();
    const intake = await deps.transport.startLocalFirst(context, analysis, manifest);
    missingFiles = intake.missingFiles;
    uploadFiles = manifest.files;
  }
  for (const fileId of new Set(missingFiles)) {
    const file = uploadFiles.find((entry) => entry.fileId === fileId);
    if (!file) throw Error("UNIVERSAL_V3_CAPTURE_SCOPE");
    await current();
    const bytes = await readImportOriginal(context.accountId, file.sha256, file.length);
    if (!bytes) throw Error("UNIVERSAL_V3_CAPTURE_PENDING");
    await current();
    await deps.transport.uploadLocalFirst(context, analysis, file.fileId, bytes);
  }
  await current();
  return deps.transport.readLocalFirst(context, analysis);
}
