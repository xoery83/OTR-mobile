import { z } from "zod";
import { coreUuid } from "../trip/tripCoreV2";

const base = z.object({
  accountId: coreUuid,
  tripId: coreUuid,
  inviteId: coreUuid,
  issueOperationId: coreUuid,
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  maxUses: z.number().int().min(1).max(2147483647).nullable(),
});

export const tripInvitationStateVersionHeader = "OTR-Trip-Invite-State";

export const tripInvitationSnapshot = z.union([
  base.extend({ status: z.literal("OPEN"), token: z.string().min(1).max(1024) }).strict(),
  base.extend({ status: z.literal("OPEN"), managementOnly: z.literal(true) }).strict(),
  base.extend({ status: z.enum(["CLOSED", "EXPIRED"]) }).strict(),
]);

export type TripInvitationSnapshot = z.infer<typeof tripInvitationSnapshot>;
