import type { ImportSubmission } from "@/data/repositories/importSubmissionRepository";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import { suggestChineseActivityDate } from "@/domain/capture/importCivilFacts";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { universalV3MissingFields, type V3AdmissionRow } from "./universalV3Review";

type Candidate = V3AdmissionRow["candidate"];

// Reuse the same immutable material as Review. The normalized value is used in
// the existing admission plan, with the same candidate and operation identity.
export async function prepareUniversalV3ReviewCandidates(
  model: CaptureJobReadModel, candidates: Candidate[], isCurrent: () => boolean,
): Promise<Candidate[]> {
  const suggestion = await readShortDateSuggestion(model, candidates, isCurrent).catch(() => undefined);
  if (!suggestion || !isCurrent()) return candidates;
  return candidates.map((candidate) => candidate.candidateId === suggestion.id
    ? { ...candidate, fields: { ...candidate.fields, "schedule.start.local_date": suggestion.date } }
    : candidate);
}

async function readShortDateSuggestion(model: CaptureJobReadModel, candidates: Candidate[], isCurrent: () => boolean) {
  const [candidate] = candidates;
  const [input] = model.inputs;
  const tripId = model.batch.context.tripPrior?.id ?? model.assignedTripId;
  const accountId = model.batch.accountId;
  if (
    candidates.length !== 1 || candidate.kind !== "P1" ||
    model.inputs.length !== 1 || input.kind !== "TEXT" || input.state !== "ACCEPTED" ||
    !tripId || !input.contentSha256 || !input.contentByteCount ||
    candidate.documentIds.length !== 1 ||
    candidate.documentIds[0] !== localImportDocumentId(accountId, tripId, input.contentSha256) ||
    !universalV3MissingFields(candidate).some((field) => field.key === "schedule.start.local_date")
  ) return;
  if (!isCurrent() || await requireAdoptedUserId() !== accountId || !isCurrent()) return;
  const [{ readLocalTripRepository }, { readImportOriginal }] = await Promise.all([
    import("@/data/auth/localTripAccess"),
    import("@/data/files/importOriginalFileStore"),
  ]);
  const [trip, bytes] = await Promise.all([
    readLocalTripRepository().then((repository) => repository.getTrip(tripId)),
    readImportOriginal(accountId, input.contentSha256, input.contentByteCount),
  ]);
  if (!trip?.startDate || !trip.endDate || !bytes) return;
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const date = suggestChineseActivityDate(text, trip.startDate, trip.endDate);
  if (date) return { id: candidate.candidateId, date };
}


// Persist the exact plan the person confirmed. Existing resolutions keep priority.
export function confirmedReviewRows(prior: ImportSubmission, rows: V3AdmissionRow[]): ImportSubmission {
  const resolutions = { ...prior.resolutions };
  for (const { candidate, decision } of rows) {
    if (decision && decision.action !== "UPDATE" && !resolutions[candidate.candidateId])
      resolutions[candidate.candidateId] = { candidate, decision };
  }
  return { ...prior, confirmed: true, resolutions };
}
