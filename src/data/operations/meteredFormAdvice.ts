import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import {
  AI_FORM_FIELD_CONTRACT,
  adviceResponse,
  outputFields,
  rentalDetailFields,
  formRequest,
  type FormRequest,
} from "@/domain/intelligence/aiFormContracts";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { explicitStayTimelineClock, type StayTimelineClock } from "@/domain/intelligence/stayTimelineClock";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { captureAccountRequestContext, type AccountRequestContext } from "../auth/accountRequestContext";
import { ApiClientError } from "../api/client";
import { stayFormReferences } from "./meteredFormAdviceStayReferences";
import type { CaptureLocalExtraction } from "@/native/captureLocalExtraction";
import type { createUniversalImportTransport } from "../api/universalImportTransport";
import {
  rentalAuthorizationReference,
  rentalAuthorizationImageReferenceLabel,
  rentalAuthorizationReferenceKey,
  universalV3Manifest,
  universalV3MediaType,
  type UniversalV3Form,
} from "../api/universalV3Contracts";

const digest = (value: string | Uint8Array) => bytesToHex(sha256(value));
function scopeId(scope: readonly unknown[]) {
  const key = sha256(JSON.stringify(scope)).slice(0, 16);
  key[6] = (key[6] & 15) | 128;
  key[8] = (key[8] & 63) | 128;
  const hex = bytesToHex(key);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}


const fields = {
  P2: {
    flightNumberLiteral: ["flight_number", "marketing_flight", "operating_flight"],
    departureDate: ["origin.local_date"], departureTime: ["origin.local_time"],
    originCode: ["origin.airport_code"], originName: ["origin.place_label"],
    arrivalDate: ["destination.local_date"], arrivalTime: ["destination.local_time"],
    destinationCode: ["destination.airport_code"], destinationName: ["destination.place_label"],
  },
  P3: {
    title: ["property.name", "title"], location: ["property.address"],
    startDate: ["check_in.date", "checkin.local_date", "schedule.start.local_date"],
    startTime: ["check_in.time"],
    endDate: ["check_out.date", "checkout.local_date", "schedule.end.local_date"],
    endTime: ["check_out.time"],
  },
  P4: {
    title: ["title", "rental.company", "agency.name"],
    pickupLocation: ["pickup.place_label", "pickup.place"], returnLocation: ["return.place"],
    startDate: ["pickup.date"], startTime: ["pickup.time"],
    endDate: ["return.date"], endTime: ["return.time"],
  },
  P5: {
    title: ["service", "service.number", "operator.name", "operator"],
    transportType: ["transport_subtype"],
    departureDate: ["origin.local_date"], departureTime: ["origin.local_time"],
    departureLocation: ["origin.place_label"],
    arrivalDate: ["destination.local_date"], arrivalTime: ["destination.local_time"],
    arrivalLocation: ["destination.place_label"],
  },
} satisfies Record<FormRequest["family"], Record<string, string[]>>;

type V3Transport = Pick<ReturnType<typeof createUniversalImportTransport>,
  "readLocalFirstExecution" | "startLocalFirst" | "uploadLocalFirst">;

function supportsStayTimelineClock(
  source: FormRequest["materials"][number] | undefined,
  field: StayTimelineClock,
  clock: unknown,
) {
  return source?.kind === "TEXT" && typeof clock === "string" &&
    explicitStayTimelineClock(field, source.text) === clock;
}

export async function readMeteredFormAdvice(
  context: AccountRequestContext,
  input: FormRequest,
  draft: object,
  transport: V3Transport,
  assertCurrent: () => void,
  options: { readOnly?: boolean; waitForResult?: boolean } = {},
) {
  const originalMaterials = input.materials;
  input = formRequest.parse(input);
  const files = new Map<string, { bytes: Uint8Array<ArrayBuffer>; material: FormRequest["materials"][number];
    pin: { fileId: string; documentId: string; sha256: string; length: number; mediaType: ReturnType<typeof universalV3MediaType> } }>();
  for (const [index, material] of input.materials.entries()) {
    const original = originalMaterials[index];
    const bytes = original.kind === "TEXT"
      ? new TextEncoder().encode(original.text)
      : Uint8Array.from(atob(original.data), (character) => character.charCodeAt(0));
    const sha = digest(bytes);
    const id = localImportDocumentId(context.accountId, context.tripId, sha);
    if (!files.has(id))
      files.set(id, { bytes, material, pin: {
        fileId: id, documentId: id, sha256: sha, length: bytes.length,
        mediaType: universalV3MediaType(bytes, material.kind === "TEXT" ? "text/plain" :
          material.kind === "PDF" ? "application/pdf" : material.mediaType),
      } });
  }
  const businessFields = input.family === "P2"
    ? Object.fromEntries(Object.entries(draft).filter(([key]) => key !== "key"))
    : draft;
  const draftSha256 = digest(canonicalCoreJson(JSON.parse(JSON.stringify(businessFields)) as Json));
  // Explicit Analyze with the same draft/material after reopening recovers the same owning form.
  const formId = scopeId([
    "otr.import.form-binding/1", context.accountId, context.tripId, input.family,
    input.binding, draftSha256, [...files.values()].map(({ pin }) => [pin.sha256, pin.mediaType]),
  ]);
  const form: UniversalV3Form = { family: input.family, formId, binding: input.binding, draftSha256 };
  const analysis = scopeId(["otr.import.form-analysis/1", formId]);
  assertCurrent();
  let status = await transport.readLocalFirstExecution(context, analysis, form);
  assertCurrent();
  if (status?.state === "OUTCOME_UNKNOWN" || status?.state === "PROCESSING")
    return { state: status.state } as const;
  if (status?.state !== "REVIEW_READY") {
    if (options.readOnly) return { state: "UNAVAILABLE" } as const;
    // Manifest creation and file intake each authorize the bound form before accepting data.
    let stageFailure: ApiClientError | undefined;
    try {
      const { missingFiles } = status?.state === "WAITING_INPUT"
        ? status
        : await transport.startLocalFirst(context, analysis, {
            version: "otr.import.local-first/1", tripId: context.tripId, mode: "TYPE_SCOPED",
            purpose: "FORM_ASSIST", family: input.family, form,
            requestTimeZone: universalV3Manifest.shape.requestTimeZone.safeParse(
              Intl.DateTimeFormat().resolvedOptions().timeZone,
            ).data,
            files: Array.from(files.values(), ({ pin }) => pin),
          });
      for (const id of missingFiles) {
        assertCurrent();
        const file = files.get(id);
        if (!file) throw Error("AI_ADVICE_BINDING_MISMATCH");
        await transport.uploadLocalFirst(context, analysis, id, file.bytes);
      }
    } catch (error) {
      assertCurrent();
      if (error instanceof ApiClientError && error.kind === "http" &&
          error.status === 403 && error.code === "UNIVERSAL_V3_INTAKE_UNAVAILABLE")
        return { state: "UNAVAILABLE" } as const;
      if (!(error instanceof ApiClientError) ||
          (error.kind === "http" && (error.status ?? 0) < 500))
        throw error;
      // The original execution read can reconcile an ambiguous write response.
      stageFailure = error;
    }
    assertCurrent();
    status = await transport.readLocalFirstExecution(context, analysis, form)
      .catch((error: unknown) => {
        assertCurrent();
        throw stageFailure ?? error;
      });
    assertCurrent();
    if (options.waitForResult) {
      // The upload starts one job. A short series of reads can pick up its result.
      const deadline = Date.now() + 7_000;
      for (const delay of [1_000, 1_000, 2_000, 2_000]) {
        if (status?.state !== "PROCESSING") break;
        const wait = Math.min(delay, deadline - Date.now());
        if (wait <= 0) break;
        await new Promise<void>((resolve) => setTimeout(resolve, wait));
        assertCurrent();
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        try {
          status = await transport.readLocalFirstExecution(
            context, analysis, form, Math.min(remaining, 2_000),
          ) ?? status;
        } catch (error) {
          assertCurrent();
          if (!(error instanceof ApiClientError) || error.kind === "validation" ||
              (error.kind === "http" && (error.status ?? 0) < 500))
            throw error;
          break;
        }
        assertCurrent();
      }
    }
    if (status?.state === "OUTCOME_UNKNOWN" || status?.state === "PROCESSING")
      return { state: status.state } as const;
    if (status?.state !== "REVIEW_READY") {
      if (stageFailure && !(stageFailure.status === 503 &&
          stageFailure.code === "UNIVERSAL_V3_INTAKE_UNAVAILABLE")) throw stageFailure;
      return { state: "UNAVAILABLE" } as const;
    }
  }
  const schema = outputFields(input.family, input.binding.mode);
  const seen = new Set<string>();
  const sourceIds = new Set<string>();
  const staySources = new Map<string, Pick<CaptureLocalExtraction, "text" | "pages" | "observations"> | null>();
  const objects = [];
  for (const candidate of status.candidates) {
    if (candidate.kind !== input.family || seen.has(candidate.candidateId))
      throw Error("AI_ADVICE_BINDING_MISMATCH");
    seen.add(candidate.candidateId);
    const ids = candidate.documentIds.map((documentId) => {
      const material = files.get(documentId)?.material;
      if (!material) throw Error("AI_ADVICE_BINDING_MISMATCH");
      return material.id;
    });
    const values: Record<string, unknown> = {};
    const observations: { label: string; value: string; sourceIds: string[] }[] = [];
    const stayDocumentId = candidate.documentIds[0];
    const stayTimelineSource =
      input.family === "P3" && candidate.documentIds.length === 1 &&
      !status.candidates.some((other) =>
        other !== candidate && other.documentIds.includes(stayDocumentId),
      )
        ? files.get(stayDocumentId)?.material
        : undefined;
    const reference = candidate.fields[rentalAuthorizationReferenceKey];
    if (input.family === "P4" && typeof reference === "string") {
      let raw: unknown;
      try { raw = JSON.parse(reference); } catch { /* Invalid optional evidence is omitted. */ }
      const result = rentalAuthorizationReference.safeParse(raw);
      if (result.success && candidate.documentIds.includes(result.data.documentId)) {
        const material = files.get(result.data.documentId)?.material;
        const fromImage = material?.kind === "IMAGE" || material?.kind === "PDF_PAGE";
        if (material && result.data.sourceKind === (fromImage ? "IMAGE" : "TEXT")) observations.push({
          label: fromImage ? rentalAuthorizationImageReferenceLabel : rentalAuthorizationReferenceKey,
          value: result.data.quote,
          sourceIds: [material.id],
        });
      }
    }
    for (const [key, paths] of Object.entries(fields[input.family])) {
      for (const path of paths) {
        const supplied = candidate.fields[path];
        if (
          input.family === "P3" &&
          (key === "startTime" || key === "endTime") &&
          !supportsStayTimelineClock(stayTimelineSource, key, supplied)
        )
          continue;
        const one = schema.safeParse({ [key]: supplied });
        if (one.success && Object.hasOwn(one.data, key) && supplied !== undefined) {
          values[key] = (one.data as Record<string, unknown>)[key];
          break;
        }
      }
    }
    if (input.family === "P4" && input.binding.mode === "EDIT") {
      const { supplier, reservedCategory } = rentalDetailFields;
      const company = supplier.safeParse(candidate.fields["rental.company"]).data ??
        supplier.safeParse(candidate.fields["agency.name"]).data;
      const category = reservedCategory.safeParse(candidate.fields["rental.category"]).data;
      if (company || category) values.rentalDetails = {
        ...(company ? { supplier: company } : {}),
        ...(category ? { reservedCategory: category } : {}),
      };
    }
    if (input.family === "P5" && values.transportType === undefined)
      values.transportType = schema.safeParse({ transportType: candidate.subtype }).success
        ? candidate.subtype : undefined;
    if (input.family === "P3" && typeof values.title === "string") {
      for (const documentId of new Set(candidate.documentIds)) {
        const file = files.get(documentId);
        if (!file) continue;
        if (!staySources.has(documentId)) {
          const source = file.material.kind === "TEXT" ? { text: file.material.text } :
            await import("@/native/captureLocalExtraction")
              .then(({ extractCaptureLocal }) => extractCaptureLocal(file.bytes, file.pin.mediaType))
              .catch(() => null);
          assertCurrent();
          staySources.set(documentId, source);
        }
        const source = staySources.get(documentId);
        if (!source) continue;
        const otherTitles = status.candidates
          .filter((other) => other !== candidate && other.documentIds.includes(documentId))
          .map(({ fields: other }) => {
            const title = other["property.name"] ?? other.title;
            return typeof title === "string" ? title : "";
          });
        for (const reference of stayFormReferences(source, values.title, otherTitles)) {
          observations.push({ ...reference, sourceIds: [file.material.id] });
        }
      }
    }
    if (!observations.length && !Object.values(values).some((value) => value !== undefined)) continue;
    ids.forEach((id) => sourceIds.add(id));
    objects.push({
      ref: candidate.candidateId, fields: values, sourceIds: ids,
      uncertainFields: [], observations: observations.slice(0, 12),
    });
  }
  return { state: "REVIEW_READY", advice: adviceResponse(input.family, input.binding.mode).parse({
    version: input.version, fieldContract: AI_FORM_FIELD_CONTRACT, family: input.family,
    mode: input.binding.mode, requestId: input.requestId, formId: input.formId,
    coverage: "PARTIAL", issues: [], objects,
    sources: input.materials.filter(({ id }) => sourceIds.has(id)).map((material) => ({
      id: material.id, kind: material.kind === "PDF" ? "PDF_TEXT" : material.kind,
      label: material.label, ...(material.kind === "PDF_PAGE" && { page: material.page }),
    })),
  }) } as const;
}

export async function requestMeteredFormAdvice(
  tripId: string, input: FormRequest, draft: object, signal: AbortSignal, assertCurrent: () => void,
  options: { readOnly?: boolean } = {},
) {
  const baseUrl = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
  if (!baseUrl) return { state: "UNAVAILABLE" } as const;
  const [{ requireActiveUserId }, { createUniversalImportTransport }] = await Promise.all([
    import("../auth/authRepository"), import("../api/universalImportTransport"),
  ]);
  assertCurrent();
  const context = await captureAccountRequestContext(tripId, requireActiveUserId);
  return readMeteredFormAdvice(context, input, draft, createUniversalImportTransport(
    requireActiveUserId, { baseUrl, signal, assertCurrent },
  ), assertCurrent, { ...options, waitForResult: !options.readOnly });
}
