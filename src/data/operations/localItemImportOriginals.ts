import { getAccountGeneration } from "../auth/accountGeneration";
import { coreCanRead } from "../../domain/trip/tripCoreV2Mutation";
import { localImportDocumentId } from "../../domain/trip/universalImportIdentity";
import { matchesRetainedUniversalV3Task, retainableUniversalV3Task } from "../api/universalV3Contracts";
import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import {
  hasImportOriginal,
  readImportOriginal,
  retainImportOriginal,
} from "../files/importOriginalFileStore";
import type { CoreAcceptedSnapshot } from "../repositories/tripCoreV2Repository";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import { readCaptureJobAssignment } from "./captureJobAssignment";

function localItemImportDocuments(
  scope: AccountRequestContext,
  snapshot: CoreAcceptedSnapshot | null,
  itemId?: string,
  metadataOnly = false,
) {
  if (!snapshot) return [];
  const { actor, graph } = snapshot;
  if (actor.accountId !== scope.accountId || actor.tripId !== scope.tripId) return [];
  if (itemId) {
    const item = graph.itinerary_events.find((row) => row.id === itemId);
    if (!item || item.hidden_at || !coreCanRead(graph, actor, "ITEM", item)) return [];
  }
  const linked = itemId
    ? new Set(
        graph.trip_item_document_links
          .filter(
            (link) =>
              link.active === true &&
              link.trip_id === scope.tripId &&
              link.item_id === itemId,
          )
          .map((link) => link.document_id),
      )
    : null;
  return graph.trip_operational_documents.flatMap((row) => {
    const { id, title, sha256, media_type: mediaType, byte_size: byteCount } = row;
    const cloud = row.custody === "AUTHORIZED_COPY" && row.source_representation_id === null &&
      typeof row.custody_receipt_id === "string" && typeof row.storage_object_key === "string" &&
      row.storage_object_key === "attachment:" + row.custody_receipt_id &&
      typeof row.content_version === "number" && Number.isSafeInteger(row.content_version) &&
      row.content_version > 0 && typeof row.revision === "number" && row.revision > 0;
    const owner = row.owner_account_id === scope.accountId;
    if (
      (linked !== null && !linked.has(id)) ||
      row.trip_id !== scope.tripId ||
      (!cloud && row.custody !== "LOCAL_ONLY") ||
      row.hidden_at ||
      (!metadataOnly && !owner && !cloud) ||
      typeof row.owner_account_id !== "string" ||
      !coreCanRead(graph, actor, "DOCUMENT", row) ||
      typeof id !== "string" ||
      typeof title !== "string" ||
      typeof sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(sha256) ||
      typeof byteCount !== "number" ||
      !Number.isSafeInteger(byteCount) ||
      byteCount < 1 ||
      byteCount > 12 * 1024 * 1024 ||
      (mediaType !== "text/plain" &&
        mediaType !== "application/pdf" &&
        mediaType !== "image/png" &&
        mediaType !== "image/jpeg" &&
        mediaType !== "image/heic" &&
        mediaType !== "image/heif" &&
        mediaType !== "image/webp" &&
        mediaType !== "image/gif") ||
      (!cloud && id !== localImportDocumentId(row.owner_account_id, scope.tripId, sha256))
    )
      return [];
    return [
      {
        id,
        title,
        sha256,
        mediaType,
        byteCount,
        originalFilename: title,
        titleChanged: Number((row.field_state as {
          "trip_operational_documents.title"?: { changed_revision?: number };
        } | undefined)?.["trip_operational_documents.title"]?.changed_revision) > 1,
        linkedItemCount: graph.itinerary_events.filter(
          (item) =>
            item.trip_id === scope.tripId &&
            !item.hidden_at &&
            coreCanRead(graph, actor, "ITEM", item) &&
            graph.trip_item_document_links.some(
              (link) =>
                link.active === true &&
                link.trip_id === scope.tripId &&
                link.document_id === id &&
                link.item_id === item.id,
            ),
        ).length,
        canOpenOriginal: owner || cloud,
        ...(cloud && {
          cloud: {
            accessRevision: snapshot.certificate?.access_revision ?? 0,
            contentVersion: row.content_version as number,
            receipt: row.custody_receipt_id as string,
            revision: row.revision as number,
            owner,
            retainedSource: owner && id === localImportDocumentId(scope.accountId, scope.tripId, sha256),
          },
        }),
        recordedAt: typeof row.created_at === "string" ? row.created_at : null,
        visibility:
          row.visibility === "GROUP"
            ? ("GROUP" as const)
            : row.visibility === "SELECTED_PERSONS"
              ? ("SELECTED_PERSONS" as const)
              : ("PRIVATE" as const),
      },
    ];
  });
}

export async function localItemImportOriginals(
  tripId: string,
  itemId: string | undefined,
  generation: number,
) {
  const [
    { requireAdoptedUserId },
    { readInitializedDatabase },
    { createTripCoreV2Repository },
    { tripCoreSha256Hex },
  ] = await Promise.all([
    import("../auth/authRepository"),
    import("../db/database"),
    import("../repositories/tripCoreV2Repository"),
    import("../repositories/tripCoreSha256"),
  ]);
  const database = await readInitializedDatabase();
  const repository = createTripCoreV2Repository(
    database,
    requireAdoptedUserId,
    tripCoreSha256Hex,
  );
  const scope = await repository.captureContext(tripId);
  if (scope.generation !== generation) throw Error("IMPORT_ORIGINAL_SCOPE_CHANGED");
  const jobTrip = async (job: CaptureJobReadModel) => {
    const prior = job.batch.context.tripPrior?.id;
    if (prior) return prior;
    if (!job.allInputsAccepted) return null;
    const { getDefaultLocalCaptureInboxRepository } =
      await import("../repositories/defaultLocalCaptureInboxRepository");
    const captures = await getDefaultLocalCaptureInboxRepository();
    const assignment = await readCaptureJobAssignment(scope, job, {
      captures,
      getAccountId: requireAdoptedUserId,
      isCurrent: () => true,
    }).catch(() => null);
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    return assignment;
  };
  const presentation = async (metadataOnly = false) => {
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    const { accepted: snapshot, pending } = await repository.readItemDocumentPresentation(scope, itemId);
    if (!itemId && metadataOnly && !snapshot) throw Error("DOCUMENTS_LOCAL_STATE_UNKNOWN");
    const accepted = localItemImportDocuments(scope, snapshot, itemId, metadataOnly);
    const local = new Map(pending.filter(({ sha256, byteCount }) =>
      hasImportOriginal(scope.accountId, sha256, byteCount),
    ).map((row) => [row.id, row]));
    const ids = new Set(accepted.map(({ id }) => id));
    return {
      snapshot,
      local,
      rows: [
        ...accepted.map((row) => {
          const pendingCount = local.get(row.id)?.linkedItemCount ?? 0;
          return pendingCount ? { ...row, linkedItemCount: row.linkedItemCount + pendingCount } : row;
        }),
        ...[...local.values()].filter(({ id }) => !ids.has(id)),
      ],
    };
  };
  const documents = async (metadataOnly = false) => (await presentation(metadataOnly)).rows;
  const cache = async () => {
    const [{ createDocumentCache }, { documentCacheFiles }] = await Promise.all([
      import("../repositories/documentCache"),
      import("../files/documentCacheFiles"),
    ]);
    return createDocumentCache(database, scope, requireAdoptedUserId, documentCacheFiles);
  };
  const retainedFilename = async (document: { id: string; sha256: string; byteCount: number }) => {
    const original = await database.getFirstAsync<{ title: string }>(
      `SELECT json_extract(canonical_intent_text,'$.payload.title') AS title
       FROM trip_core_pending_intents WHERE account_id=? AND trip_id=?
       AND json_extract(canonical_intent_text,'$.command')='CREATE_DOCUMENT_METADATA'
       AND json_extract(canonical_intent_text,'$.target.id')=?
       AND state='APPLIED' ORDER BY created_at,operation_id LIMIT 1`,
      scope.accountId, scope.tripId, document.id,
    );
    if (original?.title) return original.title;
    const captured = await database.getFirstAsync<{ title: string | null }>(
      `SELECT CASE WHEN count(DISTINCT i.original_filename)=1 THEN min(i.original_filename) END AS title
       FROM capture_submission_inputs i
       JOIN capture_submission_batches b ON b.account_id=i.account_id AND b.batch_id=i.batch_id
       WHERE i.account_id=? AND json_extract(b.context_json,'$.tripPrior.id')=?
       AND i.acceptance_state='ACCEPTED' AND i.content_sha256=? AND i.content_byte_count=?
       AND length(trim(i.original_filename))>0`,
      scope.accountId, scope.tripId, document.sha256, document.byteCount,
    );
    return captured?.title || null;
  };
  return {
    documentActions: (id: string) => repository.readDocumentActions(scope, id),
    renameDocument: (id: string, expected: { documentRevision: number; accessRevision: number }, title: string) =>
      repository.enqueueDocumentRename(scope, id, expected, title),
    unlinkDocumentItem: (id: string, itemId: string, expected: {
      documentRevision: number; itemRevision: number; accessRevision: number;
    }) => repository.enqueueDocumentUnlink(scope, itemId, id, expected),
    async list() {
      const available = (await documents()).filter((row) =>
        ("cloud" in row && !!row.cloud) || hasImportOriginal(scope.accountId, row.sha256, row.byteCount),
      );
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      return available;
    },
    async metadata() {
      const rows = await documents(true);
      const owned = rows.flatMap((row) =>
        "cloud" in row && row.cloud?.owner && row.cloud.accessRevision > 0
          ? [{ ...row, cloud: row.cloud }] : [],
      );
      const copies = owned.length ? await cache().then(async (store) => {
        await store.trim();
        return store.present(owned);
      }).catch(() => new Set<string>()) : new Set<string>();
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      return rows.map((row) => ({
        ...row,
        managedCopy: copies.has(row.id),
        localAvailable: copies.has(row.id) || (
          row.canOpenOriginal && (!("cloud" in row) || !row.cloud || row.cloud.retainedSource) &&
          hasImportOriginal(scope.accountId, row.sha256, row.byteCount)),
      }));
    },
    async relationships(id: string) {
      const { rows, snapshot, local } = await presentation(true);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      if (!snapshot || !rows.some((row) => row.id === id)) return [];
      const { graph, actor } = snapshot;
      const links = new Set([
        ...graph.trip_item_document_links
          .filter(
            (link) =>
              link.active === true &&
              link.trip_id === scope.tripId &&
              link.document_id === id,
          )
          .map((link) => link.item_id),
        ...(local.get(id)?.pendingItemIds ?? []),
      ]);
      return graph.itinerary_events
        .filter(
          (item) =>
            links.has(item.id) &&
            item.trip_id === scope.tripId &&
            !item.hidden_at &&
            coreCanRead(graph, actor, "ITEM", item),
        )
        .map((item) => ({
          id: String(item.id),
          title: typeof item.title === "string" ? item.title : "",
          family:
            typeof item.experience_family === "string" ? item.experience_family : "",
          date: typeof item.start_local_date === "string" ? item.start_local_date : null,
          time: typeof item.start_local_time === "string" ? item.start_local_time : null,
          place:
            typeof item.authored_label === "string"
              ? item.authored_label
              : typeof item.accepted_address === "string"
                ? item.accepted_address
                : typeof item.authored_address === "string"
                  ? item.authored_address
                  : null,
        }));
    },
    async batches(id: string) {
      const document = (await documents()).find((row) => row.id === id);
      if (!document || ("cloud" in document && document.cloud && !document.cloud.retainedSource)) return [];
      const { getDefaultCaptureSubmissionRepository } =
        await import("./defaultCaptureSubmission");
      const submissions = await getDefaultCaptureSubmissionRepository();
      const jobs = [] as Awaited<ReturnType<typeof submissions.list>>;
      let before: { createdAt: string; batchId: string } | undefined;
      for (;;) {
        const page = await submissions.list({ limit: 100, before }, scope);
        await assertAccountRequestContext(scope, requireAdoptedUserId);
        for (const job of page) {
          if (job.batch.accountId !== scope.accountId || !job.inputs.some(
            (input) =>
              input.state === "ACCEPTED" &&
              input.contentSha256 === document.sha256 &&
              input.contentByteCount === document.byteCount,
          )) continue;
          if (await jobTrip(job) === scope.tripId) jobs.push(job);
        }
        if (page.length < 100) break;
        const last = page.at(-1)!;
        before = { createdAt: last.batch.createdAt, batchId: last.batch.batchId };
      }
      const authorized = await documents();
      if (!authorized.some((row) => row.id === id)) return [];
      const result = [];
      for (const job of jobs) {
        const linkedDocuments = authorized.filter((row) =>
          (!("cloud" in row) || !row.cloud || row.cloud.retainedSource) && job.inputs.some(
            (input) =>
              input.state === "ACCEPTED" &&
              input.contentSha256 === row.sha256 &&
              input.contentByteCount === row.byteCount,
          ),
        );
        const otherOriginals: import("../repositories/importDocumentsRepository").ImportDocument[] =
          [];
        const remaining = job.inputs.filter(
          (input) =>
            input.state === "ACCEPTED" &&
            input.captureId &&
            !linkedDocuments.some(
              (row) =>
                row.sha256 === input.contentSha256 &&
                row.byteCount === input.contentByteCount,
            ),
        );
        if (remaining.length) {
          const { getDefaultImportDocumentsRepository } =
            await import("./defaultImportDocuments");
          const originals = await getDefaultImportDocumentsRepository();
          for (const input of remaining) {
            for (const directory of ["TRIP", "PERSONAL_INBOX"] as const) {
              try {
                const retained = await originals.read(
                  { ...scope, tripId: directory === "TRIP" ? scope.tripId : "" },
                  directory,
                  input.captureId!,
                );
                await assertAccountRequestContext(scope, requireAdoptedUserId);
                if (
                  retained.payloadId === input.payloadId &&
                  retained.sha256 === input.contentSha256 &&
                  retained.byteCount === input.contentByteCount
                )
                  otherOriginals.push(retained);
                break;
              } catch (error) {
                if (
                  !(error instanceof Error) ||
                  !["DOCUMENTS_NOT_FOUND", "DOCUMENTS_TRIP_ACCESS"].includes(
                    error.message,
                  )
                )
                  throw error;
              }
            }
          }
        }
        result.push({
          jobId: job.batch.jobId,
          batchId: job.batch.batchId,
          createdAt: job.batch.createdAt,
          documents: linkedDocuments,
          otherOriginals,
        });
      }
      return result;
    },
    async batchResults(
      jobId: string,
      batchId: string,
      previousResultIds: readonly string[] = [],
      onSuggestions?: () => void,
    ) {
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      const { getDefaultCaptureSubmissionRepository } =
        await import("./defaultCaptureSubmission");
      const original = await (
        await getDefaultCaptureSubmissionRepository()
      ).reopen(jobId, scope);
      if (
        original.batch.accountId !== scope.accountId ||
        original.batch.batchId !== batchId ||
        (await jobTrip(original)) !== scope.tripId
      )
        throw Error("DOCUMENTS_SCOPE_MISMATCH");
      const model = original.batch.context.tripPrior
        ? original
        : { ...original, assignedTripId: scope.tripId };
      const baseUrl = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
      if (!baseUrl) throw Error("DOCUMENTS_RESULTS_UNAVAILABLE");
      const { createUniversalImportTransport } =
        await import("../api/universalImportTransport");
      const transport = createUniversalImportTransport(requireAdoptedUserId, { baseUrl });
      const { readImportSubmission, retainImportTaskObservation } =
        await import("../repositories/importSubmissionRepository");
      const capability = await transport.localFirstCapability(scope, batchId);
      const submission = await readImportSubmission(model);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      const execution = capability.localFirst &&
        matchesRetainedUniversalV3Task(submission?.analysisTask, capability.existing)
        ? capability.existing : null;
      if (submission && execution && retainableUniversalV3Task(execution)) {
        await retainImportTaskObservation(model, execution, () => {
          if (scope.generation !== getAccountGeneration()) throw Error("DOCUMENTS_SCOPE_MISMATCH");
        });
        await assertAccountRequestContext(scope, requireAdoptedUserId);
      }
      if (execution?.state !== "REVIEW_READY") {
        const prior = new Set(previousResultIds);
        const snapshot = prior.size && execution ? await repository.acceptedSnapshot(scope) : null;
        await assertAccountRequestContext(scope, requireAdoptedUserId);
        const retainedItemIds = snapshot?.actor.accountId === scope.accountId &&
          snapshot.actor.tripId === scope.tripId
          ? snapshot.graph.itinerary_events.flatMap((item) =>
              typeof item.id === "string" && prior.has(item.id) &&
              item.trip_id === scope.tripId && !item.hidden_at &&
              coreCanRead(snapshot.graph, snapshot.actor, "ITEM", item)
                ? [item.id] : [],
            )
          : [];
        return { state: execution?.state ?? "UNAVAILABLE", items: [], ...(retainedItemIds.length ? { retainedItemIds } : {}) };
      }
      const hasSuggestions = execution.candidates.length > 0;
      if (hasSuggestions) onSuggestions?.();
      const activity = import("./universalV3Activity");
      const retainedResults = activity.then(({ readRetainedUniversalV3Results }) =>
        readRetainedUniversalV3Results(model, execution.candidates),
      );
      const reviewInputs = hasSuggestions
        ? Promise.all([
            import("./universalV3Review"),
            import("../api/tripCoreV2Transport"),
            import("../repositories/tripCoreSha256"),
            import("@/domain/trip/tripCoreV2Commands"),
          ])
            .then(async ([
              { planUniversalV3Batch },
              { createCoreV2Transport },
              { tripCoreSha256Hex },
              { coreCapabilitiesSchema },
            ]) => {
              const core = createCoreV2Transport(requireAdoptedUserId, tripCoreSha256Hex);
              const available = await core.capabilities(scope);
              return {
                planUniversalV3Batch,
                capabilities: coreCapabilitiesSchema.parse(available),
                submission,
              };
            })
            .catch(() => null)
        : null;
      const initialReadback = await retainedResults;
      let retained = initialReadback;
      let verificationRepresentatives: string[] | undefined;
      let planned: { abstained: number; needsReview: number; needsConfirmation: boolean } | undefined;
      let reviewCandidates: typeof execution.candidates = [];
      if (initialReadback && execution.candidates.some(
        ({ candidateId }) => initialReadback.observations[candidateId] === "UNCONFIRMED",
      )) {
        try {
          const inputs = await reviewInputs;
          if (inputs) {
            const plan = inputs.planUniversalV3Batch({
              model,
              candidates: execution.candidates,
              itemIdentity: inputs.submission?.version === 2 ? "CANDIDATE" : undefined,
              snapshot: initialReadback.snapshot,
              capabilities: inputs.capabilities,
            });
            const rows = plan.filter(({ members }) => members.every(
              (id) => initialReadback.observations[id] === "UNCONFIRMED",
            ));
            if (submission?.confirmed && plan.some(({ members }) => members.length > 1)) {
              const active = plan.filter(({ disposition }) => disposition !== "ABSTAIN");
              const representatives = new Map(active.map(({ candidate }) => [candidate.candidateId, candidate]));
              const verified = await (await activity).readRetainedUniversalV3Results(
                model, execution.candidates.map((candidate) => representatives.get(candidate.candidateId) ?? candidate),
              );
              if (verified) {
                retained = verified;
                verificationRepresentatives = [...representatives.keys()];
              }
            }
            reviewCandidates = rows.filter(({ disposition }) => disposition === "REVIEW").map(({ candidate }) => candidate);
            planned = {
              abstained: rows.filter(({ disposition }) => disposition === "ABSTAIN").length,
              needsReview: rows.filter(({ disposition }) => disposition === "REVIEW").length,
              needsConfirmation: (await activity).pendingUniversalV3ConfirmationGroups(
                rows, initialReadback.observations, inputs.submission,
              ).length > 0,
            };
          }
        } catch {
          // Keep the verified outcomes if the current Review plan cannot be built.
        }
      }
      reviewCandidates.push(...execution.candidates.filter(({ candidateId }) => {
        const state = retained?.observations[candidateId];
        return state === "REVIEW_REQUIRED" || state === "ITEM_VERIFIED_RELATION_REVIEW";
      }));
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      return {
        state: execution.state,
        hasSuggestions,
        recognizedCount: execution.candidates.length,
        reviewCandidates,
        items: retained?.results ?? [],
        planned,
        observations: retained?.observations,
        verificationRepresentatives,
        taskId: execution.taskId,
        operations: retained?.operations,
      };
    },
    async privateUpload(id: string) {
      if (process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_PROMOTION !== "1" ||
          process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT !== scope.accountId ||
          process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP !== tripId) return null;
      const { nativeTransfers } = await import("../sync/documentUploadQueue");
      const queue = await nativeTransfers(scope, () => generation === getAccountGeneration());
      if (!await queue.current(id)) return null;
      return async () => {
        await queue.enqueue(id);
        void queue.wake().catch(() => { /* Retry from the existing trip synchronization lifecycle. */ });
      };
    },
    async restoreOriginalFromUri(id: string, uri: string | null) {
      const document = (await documents()).find((row) => row.id === id);
      if (!document || ("cloud" in document && document.cloud)) throw Error("IMPORT_ORIGINAL_UNAVAILABLE");
      const { openCaptureUriReader } = await import("../../native/captureUriReader");
      const { readCapturePayload } = await import("../files/capturePayloadReader");
      const payload = await readCapturePayload(
        "FILE",
        { reader: await openCaptureUriReader(uri) },
        tripCoreSha256Hex,
      );
      if (payload.byteCount !== document.byteCount || payload.sha256 !== document.sha256)
        throw Error("IMPORT_ORIGINAL_MISMATCH");
      const current = (await documents()).find((row) => row.id === id);
      if (!current || current.sha256 !== document.sha256 || current.byteCount !== document.byteCount)
        throw Error("IMPORT_ORIGINAL_SCOPE_CHANGED");
      await retainImportOriginal(scope.accountId, document.sha256, payload.bytes);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
    },
    async releaseCopy(id: string) {
      await (await cache()).release(id);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
    },
    async original(id: string) {
      const document = (await documents()).find((entry) => entry.id === id);
      if (!document) return null;
      const cloud = "cloud" in document ? document.cloud : undefined;
      // Only a verified, pre-existing owner import has a local provenance edge.
      // Shared bytes never enter the account/hash based Import source store.
      let bytes: Uint8Array | null = !cloud || cloud.retainedSource
        ? await readImportOriginal(scope.accountId, document.sha256, document.byteCount)
            .catch((error) => {
              if (cloud?.retainedSource && error instanceof Error &&
                  error.message === "IMPORT_ORIGINAL_INTEGRITY") return null;
              throw error;
            })
        : null;
      const candidate = !bytes && cloud?.owner && cloud.accessRevision > 0
        ? { ...document, cloud } : null;
      if (candidate) bytes = await cache().then((store) => store.read(candidate)).catch(() => null);
      if (!bytes && cloud) {
        const { createTripDocumentOriginalTransport } = await import("../api/tripDocumentOriginalTransport");
        await assertAccountRequestContext(scope, requireAdoptedUserId);
        bytes = await createTripDocumentOriginalTransport(requireAdoptedUserId).read({
          tripId, documentId: id, contentVersion: cloud.contentVersion,
          sha256: document.sha256, byteSize: document.byteCount,
        });
        await assertAccountRequestContext(scope, requireAdoptedUserId);
        if (bytes && candidate) {
          const downloaded = bytes;
          // A full cache must not prevent online preview of verified bytes.
          await cache().then((store) => store.publish(candidate, downloaded)).catch(() => undefined);
        }
      }
      if (!bytes) return null;
      const filename = cloud ? document.title : await retainedFilename(document);
      const current = (await documents()).find((entry) => entry.id === id);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      const after = current && "cloud" in current ? current.cloud : undefined;
      if (cloud?.accessRevision !== after?.accessRevision || cloud?.owner !== after?.owner ||
          cloud?.receipt !== after?.receipt || cloud?.revision !== after?.revision ||
          cloud?.contentVersion !== after?.contentVersion) return null;
      if (!current || current.sha256 !== document.sha256 || current.byteCount !== document.byteCount)
        return null;
      return {
        document: {
          ...current,
          originalFilename: filename ?? (current.titleChanged ? "" : current.originalFilename),
        },
        bytes,
      };
    },
  };
}
