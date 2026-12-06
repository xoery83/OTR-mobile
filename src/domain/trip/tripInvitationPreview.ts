import { z } from "zod";

export const tripInvitationPreviewPath = "/trip-invitations/preview";
export const tripInvitationPreviewLimit = 4608;

export const tripInvitationPreviewSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("VALID"),
    issuerName: z.string().max(150).optional(),
    tripName: z.string().max(256).optional(),
    destination: z.string().max(256).optional(),
    startDate: z.iso.date().optional(),
    endDate: z.iso.date().optional(),
    people: z.number().int().nonnegative().max(10_000).optional(),
    joined: z.number().int().nonnegative().max(10_000).optional(),
  }),
  z.strictObject({ status: z.literal("EXPIRED") }),
]);
export type TripInvitationPreview = z.infer<typeof tripInvitationPreviewSchema>;
