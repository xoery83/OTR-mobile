import { z } from "zod";
import { coreParticipationSchema, coreText, coreUuid } from "../trip/tripCoreV2";

// Validate the eventual authored value without normalizing the retained draft.
const draftTrimmedText = (limit: number) => {
  const text = coreText(limit);
  return z.string().refine(value => text.safeParse(value.trim()).success);
};

const draftFields = z.strictObject({
  title: draftTrimmedText(200),
  startDate: z.string().max(10),
  startTime: z.string().max(5).nullable(),
  endDate: z.string().max(10).nullable(),
  endTime: z.string().max(5).nullable(),
  location: draftTrimmedText(500).nullable(),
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
