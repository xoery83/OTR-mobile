import { z } from "zod";
import { accountContactEmailReceiptSchema } from "../../src/domain/auth/accountContactEmail";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import type { AccountContactEmailStore } from "./accountContactEmailAuthority";
import type { CorePgConnection } from "./tripCoreV2PgStorage";

const mac = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.iso.datetime();
const email = z.email().max(254);
const stateSchema = z.strictObject({
  verified: z.strictObject({ email, verifiedAt: timestamp }).nullable(),
  pending: z.strictObject({
    challengeId: coreUuid,
    email,
    expiresAt: timestamp,
    sendOperationId: coreUuid,
    delivery: z.enum(["SEND_UNKNOWN", "SENT", "SEND_REJECTED"]),
    attemptsRemaining: z.number().int().min(0).max(6),
    verifier: mac,
  }).nullable(),
  lastRequestedAt: timestamp.nullable(),
});
const operationSchema = z.strictObject({ intentMac: mac, receipt: accountContactEmailReceiptSchema });

export function createAccountContactEmailPgStore(connection: CorePgConnection): AccountContactEmailStore {
  return {
    async atomic(accountId, work) {
      const actor = coreUuid.parse(accountId);
      return connection.withLease(async (lease) => {
        let active = false;
        let pending = false;
        let failed = false;
        let committing = false;

        const run = async <T>(query: () => Promise<T>): Promise<T> => {
          if (!active || pending || failed) {
            failed = true;
            throw new Error("CONTACT_EMAIL_TRANSACTION_UNAVAILABLE");
          }
          pending = true;
          try {
            return await query();
          } catch (error) {
            failed = true;
            throw error;
          } finally {
            pending = false;
          }
        };

        try {
          await lease.query("BEGIN");
          const principal = await lease.query(
            "SELECT current_user = 'otr_account_contact_email_gateway' AS verified",
          );
          if (principal.rows[0]?.verified !== true)
            throw new Error("CONTACT_EMAIL_GATEWAY_REQUIRED");
          await lease.query("SET LOCAL lock_timeout = '3s'");
          await lease.query("SET LOCAL statement_timeout = '10s'");
          await lease.query("SELECT set_config('otr.contact_email_account_id', $1, true)", [actor]);
          // A stable lock also serializes the first mutation, when an Account has no state row yet.
          await lease.query("SELECT pg_advisory_xact_lock(hashtextextended('otr.contact-email:' || $1, 0))", [actor]);
          active = true;
          const result = await work({
            read: () => run(async () => {
              const { rows } = await lease.query(
                "SELECT state FROM otr_contact_email.account_state WHERE account_id = $1::uuid", [actor],
              );
              return rows.length
                ? stateSchema.parse(rows[0].state)
                : { verified: null, pending: null, lastRequestedAt: null };
            }),
            save: (state) => run(async () => {
              await lease.query(
                `INSERT INTO otr_contact_email.account_state (account_id, state) VALUES ($1::uuid, $2::jsonb)
                 ON CONFLICT (account_id) DO UPDATE SET state = EXCLUDED.state`,
                [actor, JSON.stringify(stateSchema.parse(state))],
              );
            }),
            findOperation: (id) => run(async () => {
              const { rows } = await lease.query(
                `SELECT intent_mac AS "intentMac", receipt FROM otr_contact_email.operations
                 WHERE account_id = $1::uuid AND operation_id = $2::uuid`,
                [actor, coreUuid.parse(id)],
              );
              return rows.length ? operationSchema.parse(rows[0]) : null;
            }),
            saveOperation: (operation) => run(async () => {
              const { intentMac, receipt } = operationSchema.parse(operation);
              if (receipt.accountId !== actor) throw new Error("CONTACT_EMAIL_RECEIPT_ACCOUNT_MISMATCH");
              const { rows } = await lease.query(
                `INSERT INTO otr_contact_email.operations AS original
                     (account_id, operation_id, intent_mac, receipt)
                 VALUES ($1::uuid, $2::uuid, $3, $4::jsonb)
                 ON CONFLICT (account_id, operation_id) DO UPDATE SET receipt = EXCLUDED.receipt
                 WHERE original.intent_mac = EXCLUDED.intent_mac
                   AND original.receipt->>'status' = 'SEND_UNKNOWN'
                   AND EXCLUDED.receipt->>'status' IN ('SENT', 'SEND_REJECTED')
                   AND (original.receipt - 'status') = (EXCLUDED.receipt - 'status')
                 RETURNING operation_id`,
                [actor, receipt.operationId, intentMac, JSON.stringify(receipt)],
              );
              if (!rows.length) throw new Error("CONTACT_EMAIL_ORIGINAL_RECEIPT_CONFLICT");
            }),
            reserveRecipient: (recipientMac, now, nextAllowedAt) => run(async () => {
              const { rows } = await lease.query(
                `INSERT INTO otr_contact_email.recipient_cooldown AS cooldown (recipient_mac, next_allowed_at)
                 VALUES ($1, $3::timestamptz)
                 ON CONFLICT (recipient_mac) DO UPDATE SET next_allowed_at = EXCLUDED.next_allowed_at
                 WHERE cooldown.next_allowed_at <= $2::timestamptz
                 RETURNING recipient_mac`,
                [mac.parse(recipientMac), timestamp.parse(now), timestamp.parse(nextAllowedAt)],
              );
              return rows.length === 1;
            }),
          });
          active = false;
          if (pending || failed) throw new Error("CONTACT_EMAIL_TRANSACTION_INCOMPLETE");
          committing = true;
          await lease.query("COMMIT");
          return result;
        } catch (error) {
          active = false;
          if (pending || committing) {
            // A COMMIT acknowledgement can be lost. Discard the lease and recover the original.
            lease.retire();
          } else {
            try {
              await lease.query("ROLLBACK");
            } catch {
              lease.retire();
            }
          }
          throw error;
        }
      });
    },
  };
}
