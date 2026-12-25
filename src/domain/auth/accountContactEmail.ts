import { z } from "zod";
import { coreUuid } from "../trip/tripCoreV2";

export const accountContactEmailPath = "/v1/account/contact-email";
export const contactEmailCacheKey = (accountId: string) =>
  `otr.account.contact-email.verified.${accountId}`;
export const contactEmailCodeLength = 8;
export const contactEmailSendCooldownMs = 60_000;
export const accountContactEmailPurpose = "VERIFY_ACCOUNT_CONTACT_EMAIL" as const;

const email = z.email().max(254);
const timestamp = z.iso.datetime();

export const accountContactEmailCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("REQUEST_VERIFICATION"),
    operationId: coreUuid,
    email: z
      .string()
      .trim()
      .pipe(email)
      .transform((address) => {
        const domain = address.lastIndexOf("@");
        return address.slice(0, domain) + address.slice(domain).toLowerCase();
      }),
  }),
  z.strictObject({
    kind: z.literal("VERIFY"),
    operationId: coreUuid,
    challengeId: coreUuid,
    code: z.string().regex(/^\d{8}$/),
  }),
]);

export const accountContactEmailSnapshotSchema = z.strictObject({
  accountId: coreUuid,
  verified: z.strictObject({ email, verifiedAt: timestamp }).nullable(),
  pending: z
    .strictObject({
      challengeId: coreUuid,
      email,
      expiresAt: timestamp,
      delivery: z.enum(["SEND_UNKNOWN", "SENT"]),
      attemptsRemaining: z.number().int().min(1).max(6),
    })
    .nullable(),
});

const receipt = z.strictObject({
  accountId: coreUuid,
  operationId: coreUuid,
  recordedAt: timestamp,
});
export const accountContactEmailReceiptSchema = z.union([
  receipt.extend({
    status: z.enum(["SEND_UNKNOWN", "SENT", "SEND_REJECTED"]),
    challengeId: coreUuid,
    expiresAt: timestamp,
  }),
  receipt.extend({
    status: z.enum(["RATE_LIMITED", "ALREADY_VERIFIED"]),
  }),
  receipt.extend({
    status: z.enum([
      "VERIFIED",
      "INVALID_CODE",
      "EXHAUSTED",
      "EXPIRED",
      "CHALLENGE_UNAVAILABLE",
    ]),
    challengeId: coreUuid,
  }),
]);
export type AccountContactEmailCommand = z.infer<typeof accountContactEmailCommandSchema>;
export type AccountContactEmailSnapshot = z.infer<
  typeof accountContactEmailSnapshotSchema
>;
export type AccountContactEmailReceipt = z.infer<typeof accountContactEmailReceiptSchema>;
