import { z } from "zod";
import { civilDate, flightNumber } from "./flightEnrichmentContracts";
import { localCalendarDate } from "../trip/dayReadModel";

export const AI_FORM_FIELD_CONTRACT = "OTR-AI-FORM-FIELDS-V2-2026-11-21.1";
export const aiFormPath = /^\/v2\/trips\/([^/]+)\/(form-assist|flight-enrichment)$/;
export const aiFormBodyLimit = 24 * 1024 * 1024;
export const aiFlightBodyLimit = 8192;
export const materialBytes = 12 * 1024 * 1024;
export const imageBytes = 2 * 1024 * 1024;
export const textBytes = 32 * 1024;
const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const zone = text(128).refine((value) => {
  try {
    if (/^[+-]/.test(value)) return false;
    localCalendarDate("2000-01-01T12:00:00Z", value);
    return true;
  } catch {
    return false;
  }
});
const materialLabel = { id, label: text(255) };
const data = z
  .string()
  .min(4)
  .max((materialBytes * 4) / 3);
const imageMime = z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const material = z.discriminatedUnion("kind", [
  z.strictObject({ ...materialLabel, kind: z.literal("TEXT"), text: text(textBytes) }),
  z.strictObject({ ...materialLabel, kind: z.literal("PDF"), data }),
  z.strictObject({
    ...materialLabel,
    kind: z.literal("IMAGE"),
    mediaType: imageMime,
    data,
  }),
  z.strictObject({
    ...materialLabel,
    kind: z.literal("PDF_PAGE"),
    mediaType: imageMime,
    data,
    page: z.number().int().positive().max(10000),
  }),
]);
export const aiFormBinding = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("CREATE") }),
  z.strictObject({
    mode: z.literal("EDIT"),
    targetItemId: z.uuid(),
    targetRevision: z.number().int().positive().safe(),
  }),
]);
const envelope = {
  version: z.literal("otr.form-assist/1"),
  requestId: id,
  formId: id,
  binding: aiFormBinding,
};
export const formRequest = z.strictObject({
  ...envelope,
  family: z.enum(["P2", "P3", "P4", "P5"]),
  materials: z.array(material).min(1).max(5),
});
export const flightRequest = z.strictObject({
  ...envelope,
  trigger: z.literal("USER_CLICK"),
  flightNumber,
  departureDate: civilDate,
  originCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  destinationCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
});
export type FormRequest = z.infer<typeof formRequest>;
export type FlightRequest = z.infer<typeof flightRequest>;
type Family = FormRequest["family"];

const p2 = z
  .strictObject({
    flightNumberLiteral: text(255),
    departureDate: civilDate,
    originCode: text(8),
    originName: text(255),
    originTerminal: text(128),
    departureTime: clock,
    departureZone: zone,
    destinationCode: text(8),
    destinationName: text(255),
    destinationTerminal: text(128),
    arrivalDate: civilDate,
    arrivalTime: clock,
    arrivalZone: zone,
  })
  .partial();
const p3 = z
  .strictObject({
    title: text(200),
    location: text(500),
    startDate: civilDate,
    endDate: civilDate,
    startTime: clock,
    endTime: clock,
    description: text(5000),
  })
  .partial();
const p4 = z
  .strictObject({
    title: text(200),
    startDate: civilDate,
    startTime: clock,
    endDate: civilDate,
    endTime: clock,
    pickupLocation: text(500),
    returnLocation: text(500),
    description: text(5000),
  })
  .partial();
const rentalDetails = z
  .strictObject({
    supplier: text(500),
    reservedCategory: text(500),
    actualVehicleModel: text(500),
    verifiedPlate: text(64),
  })
  .partial();
const p5 = z
  .strictObject({
    transportType: z.enum(["TRAIN", "BUS", "FERRY", "WATER_TAXI", "SHUTTLE", "TRANSFER"]),
    title: text(200),
    departureDate: civilDate,
    departureTime: clock,
    departureLocation: text(500),
    arrivalDate: civilDate,
    arrivalTime: clock,
    arrivalLocation: text(500),
    description: text(5000),
  })
  .partial();

export function outputFields(family: Family, mode: FormRequest["binding"]["mode"]) {
  switch (family) {
    case "P2":
      return p2;
    case "P3":
      return p3;
    case "P4":
      return mode === "EDIT"
        ? p4.extend({ rentalDetails: rentalDetails.optional() })
        : p4;
    case "P5":
      return p5;
  }
}
export const rentalDetailFields = rentalDetails.shape;
export const rentalFieldPaths = Object.keys(rentalDetailFields).map(
  (key) => "rentalDetails." + key,
);

export type AiFamily = FormRequest["family"];
export type AiBinding = FormRequest["binding"];
export type AiMaterial = FormRequest["materials"][number];

export function adviceResponse(family: AiFamily, mode: AiBinding["mode"]) {
  return z.strictObject({
    version: envelope.version,
    fieldContract: z.literal(AI_FORM_FIELD_CONTRACT),
    family: z.literal(family),
    mode: z.literal(mode),
    requestId: id,
    formId: id,
    coverage: z.enum(["COMPLETE", "PARTIAL", "UNKNOWN"]),
    issues: z.array(text(128)).max(8),
    sources: z
      .array(
        z.object({
          id,
          kind: z.enum(["TEXT", "PDF_TEXT", "IMAGE", "PDF_PAGE", "WEB"]),
          label: text(255).optional(),
          url: z.url().optional(),
          page: z.number().int().positive().optional(),
          pages: z.array(z.number().int().positive()).optional(),
          observedAt: z.iso.datetime().optional(),
        }),
      )
      .max(32),
    objects: z
      .array(
        z.strictObject({
          ref: id,
          sourceIds: z.array(id).min(1).max(32),
          fields: outputFields(family, mode),
          uncertainFields: z.array(text(128)).max(32),
          observations: z
            .array(
              z.strictObject({
                label: text(128),
                value: text(2000),
                sourceIds: z.array(id).min(1).max(5),
              }),
            )
            .max(12),
          quotes: z
            .array(
              z.strictObject({
                field: text(40),
                sourceId: id,
                text: text(1000),
              }),
            )
            .max(13)
            .optional(),
        }),
      )
      .max(32),
  });
}
export type AiAdvice = z.infer<ReturnType<typeof adviceResponse>>;
export type AiObject = Omit<AiAdvice["objects"][number], "fields"> & {
  fields: Record<string, string | Record<string, string | undefined> | undefined>;
};
