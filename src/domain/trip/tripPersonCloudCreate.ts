import { localPersonNameSlotSchema } from "./localTripPerson";
import { z } from "zod";
import { coreUuid, coreText, coreRevision, coreHash } from "./tripCoreV2";
export const personCloudCreateKind = "TRIP_PERSON_CLOUD_CREATE";
export const personCloudCreateSchema = z.strictObject({
  version: z.literal(1),
  operationId: coreUuid,
  tripId: coreUuid,
  personId: coreUuid,
  tripCreateOperationId: coreUuid,
  dataOwnership: z.literal("CLOUD_SHARED_AUTHORED"),
  displayName: coreText(256).refine((v) => v.length > 0 && v === v.trim()),
});
export type PersonCloudCreate = z.infer<typeof personCloudCreateSchema>;
export const personCloudCreateReceiptSchema = z
  .strictObject({
    receiptVersion: z.literal(1),
    actorAccountId: coreUuid,
    request: personCloudCreateSchema,
    person: z.strictObject({
      personId: coreUuid,
      tripId: coreUuid,
      displayName: coreText(256),
      status: z.literal("unlinked"),
      userId: z.null(),
      participationActive: z.literal(true),
      participationRevision: z.literal(0),
    }),
    acceptedAt: z.iso.datetime({ offset: true }),
  })
  .superRefine((r, c) => {
    if (
      r.person.personId !== r.request.personId ||
      r.person.tripId !== r.request.tripId ||
      r.person.displayName !== r.request.displayName
    )
      c.addIssue({ code: "custom", message: "PERSON_RECEIPT_BINDING" });
  });
export type PersonCloudCreateReceipt = z.infer<typeof personCloudCreateReceiptSchema>;

// Existing-Trip requests use current server Owner authority, never a fabricated parent.
export const personCloudCreateV2Schema = personCloudCreateSchema
  .omit({
    tripCreateOperationId: true,
  })
  .extend({
    version: z.literal(2),
    expectedEpoch: coreUuid,
    expectedAccessRevision: coreRevision,
  });
export const personCloudCreateCommandSchema = z.discriminatedUnion("version", [
  personCloudCreateSchema,
  personCloudCreateV2Schema,
]);
export type PersonCloudCreateCommand = z.infer<typeof personCloudCreateCommandSchema>;
export const personCloudCreateV2ReceiptSchema = z
  .strictObject({
    ...personCloudCreateReceiptSchema.shape,
    receiptVersion: z.literal(2),
    request: personCloudCreateV2Schema,
  })
  .superRefine((r, c) => {
    if (
      r.person.personId !== r.request.personId ||
      r.person.tripId !== r.request.tripId ||
      r.person.displayName !== r.request.displayName
    )
      c.addIssue({ code: "custom", message: "PERSON_RECEIPT_BINDING" });
  });
export const personCloudCreateCommandReceiptSchema = z.discriminatedUnion(
  "receiptVersion",
  [personCloudCreateReceiptSchema, personCloudCreateV2ReceiptSchema],
);
export type PersonCloudCreateCommandReceipt = z.infer<
  typeof personCloudCreateCommandReceiptSchema
>;

export const authoredCloudTravelersSchema = z.strictObject({
  dataOwnership: z.literal("CLOUD_SHARED_AUTHORED"),
  slots: z.array(localPersonNameSlotSchema).max(256),
});
export type AuthoredCloudTravelers = z.infer<typeof authoredCloudTravelersSchema>;

const personSchema = z
  .strictObject({
    personId: coreUuid,
    ledgerMemberId: coreUuid.nullable(),
    memberMappingStatus: z.enum(["VERIFIED", "UNAVAILABLE"]),
    mappingReasonCode: z.string().min(1).nullable(),
    displayName: z.string(),
    role: z.enum(["OWNER", "ORGANIZER", "MEMBER"]).nullable(),
    participationActive: z.boolean().nullable(),
    participationRevision: z.number().int().nonnegative().safe().nullable(),
  })
  .refine((p) =>
    p.memberMappingStatus === "VERIFIED"
      ? p.ledgerMemberId !== null && p.mappingReasonCode === null
      : p.ledgerMemberId === null && p.mappingReasonCode !== null,
  );
export const rosterSnapshotSchema = z
  .strictObject({
    tripId: coreUuid,
    actorAccountId: coreUuid,
    rosterHash: coreHash,
    complete: z.boolean(),
    existingPersonV2: z.literal(true).optional(),
    memberMappingsComplete: z.boolean(),
    memberMappingHash: coreHash,
    people: z.array(personSchema).max(20000),
  })
  .refine(
    (r) =>
      r.memberMappingsComplete ===
      r.people.every((p) => p.memberMappingStatus === "VERIFIED"),
  );
