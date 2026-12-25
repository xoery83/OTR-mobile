import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import {
  accountContactEmailCommandSchema,
  contactEmailSendCooldownMs,
  accountContactEmailPurpose,
  accountContactEmailReceiptSchema,
  accountContactEmailSnapshotSchema,
  type AccountContactEmailCommand,
  type AccountContactEmailReceipt,
  type AccountContactEmailSnapshot,
} from "../../src/domain/auth/accountContactEmail";
import { isNormalAccount, type AuthenticatedAccount } from "./authAccountQualification";

const challengeLifetimeMs = 10 * 60_000;
const maximumAttempts = 6;

type VerifiedContact = NonNullable<AccountContactEmailSnapshot["verified"]>;
type Pending = {
  challengeId: string;
  email: string;
  expiresAt: string;
  sendOperationId: string;
  delivery: "SEND_UNKNOWN" | "SENT" | "SEND_REJECTED";
  attemptsRemaining: number;
  verifier: string;
};

export type AccountContactEmailState = {
  verified: VerifiedContact | null;
  pending: Pending | null;
  lastRequestedAt: string | null;
};
export type AccountContactEmailOperation = {
  intentMac: string;
  receipt: AccountContactEmailReceipt;
};

type ContactEmailTransaction = {
  read(): Promise<AccountContactEmailState>;
  save(state: AccountContactEmailState): Promise<void>;
  findOperation(id: string): Promise<AccountContactEmailOperation | null>;
  saveOperation(operation: AccountContactEmailOperation): Promise<void>;
  // Reserve by destination across accounts, inside the same committed transaction.
  reserveRecipient(
    recipientMac: string,
    now: string,
    nextAllowedAt: string,
  ): Promise<boolean>;
};
export type AccountContactEmailStore = {
  // Serialize writes for this Account. Return the callback result only after commit.
  atomic<T>(
    accountId: string,
    work: (tx: ContactEmailTransaction) => Promise<T>,
  ): Promise<T>;
};

export type AccountContactEmailSender = {
  // Only the Contact Email sender receives this code. Use the generated challengeId for provider
  // idempotency and the dedicated Contact Email template.
  send(
    input: {
      purpose: typeof accountContactEmailPurpose;
      operationId: string;
      challengeId: string;
      email: string;
      code: string;
      expiresAt: string;
    },
    signal: AbortSignal,
  ): Promise<"ACCEPTED" | "REJECTED">;
};

export class AccountContactEmailError extends Error {
  constructor(public readonly code: "NORMAL_ACCOUNT_REQUIRED" | "OPERATION_MISMATCH") {
    super(code);
  }
}

export function createAccountContactEmailAuthority({
  store,
  sender,
  verifierKey,
  now = Date.now,
}: {
  store: AccountContactEmailStore;
  sender: AccountContactEmailSender;
  verifierKey: Uint8Array;
  now?: () => number;
}) {
  if (verifierKey.byteLength < 32) throw new Error("CONTACT_EMAIL_VERIFIER_KEY_REQUIRED");
  const key = Buffer.from(verifierKey);

  function requireAccount(account: AuthenticatedAccount) {
    if (!isNormalAccount(account))
      throw new AccountContactEmailError("NORMAL_ACCOUNT_REQUIRED");
    return account.id;
  }

  function mac(label: string, parts: unknown[]) {
    return createHmac("sha256", key)
      .update(JSON.stringify([accountContactEmailPurpose, label, ...parts]))
      .digest("hex");
  }

  function equalMac(a: string, b: string) {
    if (a.length !== 64 || b.length !== 64) return false;
    const left = Buffer.from(a, "hex"),
      right = Buffer.from(b, "hex");
    return left.length === 32 && right.length === 32 && timingSafeEqual(left, right);
  }

  function checkedReceipt(raw: unknown, accountId: string, operationId: string) {
    const receipt = accountContactEmailReceiptSchema.parse(raw);
    if (receipt.accountId !== accountId || receipt.operationId !== operationId)
      throw new Error("CONTACT_EMAIL_RESULT_BINDING");
    return receipt;
  }

  async function execute(
    account: AuthenticatedAccount,
    raw: AccountContactEmailCommand,
    signal: AbortSignal,
  ) {
    const accountId = requireAccount(account);
    signal.throwIfAborted();
    const input = accountContactEmailCommandSchema.parse(raw);
    const { operationId } = input;
    const intentMac = mac("operation", [accountId, input]);
    const staged = await store.atomic(accountId, async (tx) => {
      signal.throwIfAborted();
      const original = await tx.findOperation(operationId);
      if (original) {
        if (!equalMac(intentMac, original.intentMac))
          throw new AccountContactEmailError("OPERATION_MISMATCH");
        return { receipt: checkedReceipt(original.receipt, accountId, operationId) };
      }
      const currentTime = now();
      const recordedAt = new Date(currentTime).toISOString();
      const state = await tx.read();
      async function record(result: {
        status: string;
        challengeId?: string;
        expiresAt?: string;
      }) {
        const receipt = accountContactEmailReceiptSchema.parse({
          accountId,
          operationId,
          recordedAt,
          ...result,
        });
        await tx.saveOperation({ intentMac, receipt });
        return receipt;
      }

      if (input.kind === "REQUEST_VERIFICATION") {
        if ((state.verified ?? account.googleContact)?.email === input.email)
          return { receipt: await record({ status: "ALREADY_VERIFIED" }) };
        if (
          (state.lastRequestedAt &&
            currentTime < Date.parse(state.lastRequestedAt) + contactEmailSendCooldownMs) ||
          !(await tx.reserveRecipient(
            mac("delivery", [input.email.toLowerCase()]),
            recordedAt,
            new Date(currentTime + contactEmailSendCooldownMs).toISOString(),
          ))
        )
          return { receipt: await record({ status: "RATE_LIMITED" }) };
        const challengeId = randomUUID();
        const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
        const expiresAt = new Date(currentTime + challengeLifetimeMs).toISOString();
        const pending: Pending = {
          challengeId,
          email: input.email,
          expiresAt,
          sendOperationId: operationId,
          delivery: "SEND_UNKNOWN",
          attemptsRemaining: maximumAttempts,
          verifier: mac("code", [accountId, challengeId, input.email, code]),
        };
        await tx.save({ ...state, pending, lastRequestedAt: recordedAt });
        return {
          receipt: await record({ status: "SEND_UNKNOWN", challengeId, expiresAt }),
          delivery: { challengeId, email: input.email, code, expiresAt },
        };
      }

      const { challengeId } = input,
        pending = state.pending;
      let status: string;
      if (
        !pending ||
        pending.challengeId !== challengeId ||
        pending.delivery === "SEND_REJECTED"
      )
        status = "CHALLENGE_UNAVAILABLE";
      else if (currentTime >= Date.parse(pending.expiresAt)) status = "EXPIRED";
      else if (pending.attemptsRemaining <= 0) status = "EXHAUSTED";
      else if (
        !equalMac(
          mac("code", [accountId, challengeId, pending.email, input.code]),
          pending.verifier,
        )
      ) {
        const attemptsRemaining = pending.attemptsRemaining - 1;
        status = attemptsRemaining ? "INVALID_CODE" : "EXHAUSTED";
        await tx.save({ ...state, pending: { ...pending, attemptsRemaining } });
      } else {
        status = "VERIFIED";
        await tx.save({
          ...state,
          pending: null,
          verified: { email: pending.email, verifiedAt: recordedAt },
        });
      }
      return { receipt: await record({ status, challengeId }) };
    });

    if (!staged.delivery || signal.aborted) return staged.receipt;
    const { challengeId, email, code, expiresAt } = staged.delivery;
    let status: "SENT" | "SEND_REJECTED";
    try {
      const result = await sender.send(
        {
          purpose: accountContactEmailPurpose,
          operationId,
          challengeId,
          email,
          code,
          expiresAt,
        },
        signal,
      );
      status = result === "ACCEPTED" ? "SENT" : "SEND_REJECTED";
    } catch {
      return staged.receipt;
    }

    // A lost sender reply or storage failure leaves the original operation SEND_UNKNOWN.
    // Another call with this Operation only reads it and cannot send again.
    return store.atomic(accountId, async (tx) => {
      const operation = await tx.findOperation(operationId);
      if (!operation || operation.intentMac !== intentMac)
        throw new AccountContactEmailError("OPERATION_MISMATCH");
      const receipt = checkedReceipt(
        { ...operation.receipt, status },
        accountId,
        operationId,
      );
      await tx.saveOperation({ intentMac, receipt });
      const state = await tx.read();
      if (
        state.pending?.sendOperationId === operationId &&
        state.pending.challengeId === challengeId
      )
        await tx.save({ ...state, pending: { ...state.pending, delivery: status } });
      return receipt;
    });
  }

  return {
    execute,
    read(account: AuthenticatedAccount) {
      const accountId = requireAccount(account);
      return store.atomic(accountId, async (tx) => {
        const { verified, pending } = await tx.read();
        return accountContactEmailSnapshotSchema.parse({
          accountId,
          verified: verified ?? account.googleContact ?? null,
          pending:
            pending &&
            pending.delivery !== "SEND_REJECTED" &&
            pending.attemptsRemaining > 0 &&
            Date.parse(pending.expiresAt) > now()
              ? {
                  challengeId: pending.challengeId,
                  email: pending.email,
                  expiresAt: pending.expiresAt,
                  delivery: pending.delivery,
                  attemptsRemaining: pending.attemptsRemaining,
                }
              : null,
        });
      });
    },
    recover(account: AuthenticatedAccount, operationId: string) {
      const accountId = requireAccount(account);
      return store.atomic(accountId, async (tx) => {
        const original = await tx.findOperation(operationId);
        return original ? checkedReceipt(original.receipt, accountId, operationId) : null;
      });
    },
  };
}
