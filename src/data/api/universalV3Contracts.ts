import { z } from "zod";
import { aiFormBinding } from "../../domain/intelligence/aiFormContracts";

const MiB = 1024 * 1024;
const mimeTypes = [
  "text/plain",
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;
// Detect supported originals from bytes, never from the filename.
export function universalV3MediaType(bytes: Uint8Array, declared: string | null) {
  const prefix = (values: number[], offset = 0) =>
    values.every((value, i) => bytes[offset + i] === value);
  let actual: (typeof mimeTypes)[number] | null = null;
  if (prefix([137, 80, 78, 71, 13, 10, 26, 10])) actual = "image/png";
  else if (prefix([255, 216, 255])) actual = "image/jpeg";
  else if (prefix([82, 73, 70, 70]) && prefix([87, 69, 66, 80], 8)) actual = "image/webp";
  else if (prefix([71, 73, 70, 56, 55, 97]) || prefix([71, 73, 70, 56, 57, 97]))
    actual = "image/gif";
  else if (prefix([37, 80, 68, 70, 45])) actual = "application/pdf";
  else if (declared === "text/plain") {
    const encoding = prefix([255, 254])
      ? "utf-16le"
      : prefix([254, 255])
        ? "utf-16be"
        : "utf-8";
    try {
      const value = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      if (value.trim() && !value.includes("\0")) actual = "text/plain";
    } catch {
      throw Error("UNIVERSAL_V3_FILE_FORMAT");
    }
  }
  if (!actual || declared !== actual) throw Error("UNIVERSAL_V3_FILE_FORMAT");
  return actual;
}
export const universalV3Families = ["P1", "P2", "P3", "P4", "P5", "P6"] as const;
const file = z
  .strictObject({
    fileId: z.uuid(),
    documentId: z.uuid(),
    mediaType: z.enum(mimeTypes),
    length: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .refine(
    ({ mediaType, length }) =>
      length <=
      (mediaType === "text/plain"
        ? MiB
        : mediaType === "application/pdf"
          ? 10 * MiB
          : 12 * MiB),
  );
export const universalV3Form = z.strictObject({
  family: z.enum(["P2", "P3", "P4", "P5"]),
  formId: z.uuid(),
  draftSha256: z.string().regex(/^[a-f0-9]{64}$/),
  binding: aiFormBinding,
});
export type UniversalV3Form = z.infer<typeof universalV3Form>;
export const universalV3FormCapability = z.strictObject({ available: z.boolean() });

export const universalV3TimeZoneHeader = "X-OTR-Import-Time-Zone";
export const universalV3RelativeInputHeader = "X-OTR-Import-Relative-Input";

const requestTimeZone = z.string().max(100).refine((value) => {
  if (value !== "UTC" && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
});

export const universalV3Manifest = z
  .strictObject({
    version: z.literal("otr.import.local-first/1"),
    tripId: z.uuid(),
    mode: z.enum(["UNIVERSAL", "TYPE_SCOPED"]),
    purpose: z.literal("FORM_ASSIST").optional(),
    requestTimeZone: requestTimeZone.optional(),
    relativeDateInputId: z.uuid().optional(),
    form: universalV3Form.optional(),
    family: z.enum(universalV3Families).optional(),
    files: z.array(file).min(1).max(5),
  })
  .refine(
    ({ mode, purpose, form, family, files, relativeDateInputId, requestTimeZone }) =>
      (mode === "TYPE_SCOPED") === (family !== undefined) &&
      (purpose === "FORM_ASSIST") === (form !== undefined) &&
      (!form || (mode === "TYPE_SCOPED" && family === form.family)) &&
      (!relativeDateInputId || (mode === "UNIVERSAL" && requestTimeZone !== undefined &&
        files.length === 1 && files[0].fileId === relativeDateInputId && files[0].mediaType === "text/plain")) &&
      new Set(files.map(({ fileId }) => fileId)).size === files.length &&
      new Set(files.map(({ documentId }) => documentId)).size === files.length &&
      files.reduce((count, entry) => count + entry.length, 0) <= 48 * MiB,
  );
export type UniversalV3Manifest = z.infer<typeof universalV3Manifest>;

export const universalV3IntakeStatus = z.strictObject({
  analysisId: z.uuid(),
  missingFiles: z.array(z.uuid()).max(5),
});

export const universalV3Candidate = z.strictObject({
  candidateId: z.uuid(),
  kind: z.enum(universalV3Families),
  subtype: z.string().min(1).max(64),
  fields: z.record(
    z.string(),
    z.union([z.string().max(8192), z.number().finite(), z.boolean()]),
  ),
  documentIds: z.array(z.uuid()).min(1).max(5),
});

// Carry draft-only evidence in the existing scalar map. Older clients ignore
// this key and continue reading the same candidate shape.
export const rentalAuthorizationReferenceKey = "reference.rental.security_authorization";
export const rentalAuthorizationImageReferenceLabel = "reference.rental.security_authorization.image";
export const rentalAuthorizationReference = z.strictObject({
  documentId: z.uuid(),
  quote: z.string().trim().min(1).max(320),
  sourceKind: z.enum(["TEXT", "IMAGE"]),
});

// Only the Worker supplies this evidence, after validating the literal source text.
export const stayTimelineClockFields = {
  startTime: { clock: "check_in.time", reference: "reference.stay.planned_arrival" },
  endTime: { clock: "check_out.time", reference: "reference.stay.planned_departure" },
} as const;
export const stayTimelineClockReference = z.strictObject({
  documentId: z.uuid(),
  quote: z.string().trim().min(1).max(320),
});

export const flightCivilZoneReferences = {
  origin: "origin.zone.source_reference",
  destination: "destination.zone.source_reference",
} as const;
export const activityCivilZoneReferenceKey = "reference.activity.start_civil_zone";
export const civilZoneSourceReference = z.strictObject({
  documentId: z.uuid(),
  quote: z.string().trim().min(1).max(320),
});
export const flightCivilZoneReference = civilZoneSourceReference;

export const universalV3TaskBindingQuery = "bindTask";
export const universalV3MaterialFailureQuery = "materialFailure";
export const universalV3ExecutionStatus = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("WAITING_INPUT"),
    missingFiles: z.array(z.uuid()).max(5),
    taskId: z.uuid().optional(),
  }),
  z.strictObject({ state: z.literal("PROCESSING"), taskId: z.uuid() }),
  z.strictObject({
    state: z.literal("REVIEW_READY"),
    taskId: z.uuid(),
    candidates: z.array(universalV3Candidate).max(32),
  }),
  z.strictObject({
    state: z.literal("NEEDS_ACTION"),
    taskId: z.uuid().optional(),
    materialFailure: z.literal("PDF_REJECTED").optional(),
  }),
  z.strictObject({ state: z.literal("OUTCOME_UNKNOWN"), taskId: z.uuid() }),
]);
export type UniversalV3ExecutionStatus = z.infer<typeof universalV3ExecutionStatus>;

export const universalV3RetainedTask = z.strictObject({
  taskId: z.uuid(),
  state: z.enum(["PROCESSING", "OUTCOME_UNKNOWN", "REVIEW_READY"]),
});
export type UniversalV3RetainedTask = z.infer<typeof universalV3RetainedTask>;

export function matchesRetainedUniversalV3Task(
  original: UniversalV3RetainedTask | undefined,
  observed: UniversalV3ExecutionStatus | null,
) {
  if (!original) return true;
  if (observed?.taskId !== original.taskId) return false;
  if (original.state === "REVIEW_READY") return observed.state === "REVIEW_READY";
  if (original.state === "OUTCOME_UNKNOWN")
    return observed.state === "OUTCOME_UNKNOWN" || observed.state === "REVIEW_READY";
  return true;
}

export function retainableUniversalV3Task(observed: UniversalV3ExecutionStatus | null): UniversalV3RetainedTask | undefined {
  if (!observed?.taskId) return;
  return {
    taskId: observed.taskId,
    state: observed.state === "REVIEW_READY" || observed.state === "OUTCOME_UNKNOWN"
      ? observed.state
      : "PROCESSING",
  };
}

export const universalV3Capability = z.strictObject({
  localFirst: z.boolean(),
  existing: universalV3ExecutionStatus.nullable(),
});
