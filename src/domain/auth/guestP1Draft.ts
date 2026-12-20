import { z } from "zod";
import { coreParticipationSchema, coreText, coreUuid } from "../trip/tripCoreV2";

const draftFields = z.strictObject({
  title: coreText(200),
  startDate: z.string().max(10),
  startTime: z.string().max(5).nullable(),
  endDate: z.string().max(10).nullable(),
  endTime: z.string().max(5).nullable(),
  location: coreText(500).nullable(),
  description: coreText(5000).nullable(),
  participation: coreParticipationSchema,
});
export const guestP1DraftSnapshotSchema = z.strictObject({
  schemaId: z.literal("otr.auth.guest-p1-draft/1"),
  tripId: coreUuid,
  itemId: coreUuid,
  mode: z.enum(["CREATE", "EDIT"]),
  fields: draftFields,
  initialFields: draftFields,
  firstAttempt: z.null(),
  placeSelection: z.null(),
});
export type GuestP1DraftSnapshot = z.infer<typeof guestP1DraftSnapshotSchema>;
