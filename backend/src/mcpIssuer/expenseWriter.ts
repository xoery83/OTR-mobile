import { z } from "zod";
import { BackendError } from "../app";
import type { ManagedWriteAdmission } from "../managedWriteAdmission";
import type { CorePgConnection, CorePgLease } from "../tripCoreV2PgStorage";
import type {
  CreateLedgerPaymentRecordRequest,
  ExpenseCommandRequest,
} from "../../../src/data/api/ledgerMutationContracts";

export type PreparedExpenseWrite = {
  actor_user: string;
  target_journey: string;
  target_expense: string;
  envelope_value: ExpenseCommandRequest["envelope"];
  reason_value: string | null;
  prepared_revision: number;
  historical_base_value: unknown;
  eligibility_value: string;
  response_body_value: unknown;
  rate_snapshot_value: unknown;
  resolution_value: unknown;
};
const verifiedExpenseCommit = z.strictObject({
  data: z.unknown(),
  freshBusinessMutation: z.boolean(),
});
type WriterOutcome = { data: unknown; freshBusinessMutation?: boolean };
type PreparedResult = WriterOutcome & { error: { message: string; code?: string } | null };
export type PreparedExpenseExecutor = (
  args: PreparedExpenseWrite,
) => Promise<PreparedResult>;

export type PreparedPaymentRecordWrite = {
  actor_user: string;
  target_journey: string;
  target_expense: string;
  idempotency_key_value: string;
  payload_hash_value: string;
  payment_value: CreateLedgerPaymentRecordRequest;
  response_body_value: unknown;
};
export type PreparedPaymentRecordExecutor = (
  args: PreparedPaymentRecordWrite,
) => Promise<PreparedResult>;
type WriterContext = {
  admit: ManagedWriteAdmission;
  wireBody: unknown;
  signal: AbortSignal;
  resolution?: true;
};

async function runLockedWriter(
  connection: CorePgConnection,
  context: WriterContext,
  actor: string,
  tripId: string,
  operationId: string,
  write: (lease: CorePgLease) => Promise<WriterOutcome>,
): Promise<PreparedResult> {
  context.signal.throwIfAborted();
  return connection.withLease(
    async (lease) => {
      await lease.query("BEGIN");
      try {
        if (
          !(await context.admit(actor, { tripId, operationId }, context.wireBody, lease))
        )
          throw new BackendError(
            401,
            "MCP_WRITE_ADMISSION_DENIED",
            "The MCP authorization is no longer valid.",
          );
        let result: WriterOutcome;
        try {
          result = await write(lease);
        } catch (error) {
          const pg = error as { code?: string; message?: string };
          if (!pg.code || !pg.message) throw error;
          // The command raised. Preserve its established SQLSTATE and let the caller map it.
          await lease.query("ROLLBACK").catch(() => lease.retire());
          return { data: null, error: { code: pg.code, message: pg.message } };
        }
        if (result.data == null)
          throw new BackendError(
            503,
            "MCP_EXPENSE_RECEIPT_UNAVAILABLE",
            "The Expense writer returned no receipt.",
          );
        await lease.query("COMMIT");
        return { ...result, error: null };
      } catch (error) {
        // A commit failure is not a typed pre-commit CAS rejection.
        await lease.query("ROLLBACK").catch(() => lease.retire());
        throw error;
      }
    },
    { signal: context.signal },
  );
}

export function bindMcpIssuerExpenseWriter(
  connection: CorePgConnection,
  context: WriterContext,
): PreparedExpenseExecutor {
  return async (args) => {
    context.signal.throwIfAborted();
    if ((args.resolution_value !== null) !== (context.resolution === true))
      throw new BackendError(
        403,
        "MCP_EXPENSE_WRITER_CONTEXT_INVALID",
        "Expense approval context is invalid.",
      );
    return runLockedWriter(
      connection,
      context,
      args.actor_user,
      args.target_journey,
      args.envelope_value.idempotencyKey,
      async (lease) => {
        const result = await lease.query(
          context.resolution
            ? `SELECT mcp_oauth_state.mcp_issuer_resolve_typed_expense(
                $1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::text,$6::bigint,$7::jsonb,$8::text,$9::jsonb,$10::jsonb,$11::jsonb
              ) AS result`
            : `SELECT mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(
                $1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::text,$6::bigint,$7::jsonb,$8::text,$9::jsonb,$10::jsonb
              ) AS result`,
          [
            args.actor_user,
            args.target_journey,
            args.target_expense,
            JSON.stringify(args.envelope_value),
            args.reason_value,
            args.prepared_revision,
            args.historical_base_value === null
              ? null
              : JSON.stringify(args.historical_base_value),
            args.eligibility_value,
            JSON.stringify(args.response_body_value),
            args.rate_snapshot_value === null
              ? null
              : JSON.stringify(args.rate_snapshot_value),
            ...(context.resolution ? [JSON.stringify(args.resolution_value)] : []),
          ],
        );
        const data = result.rows[0]?.result;
        return context.resolution || data == null
          ? { data }
          : verifiedExpenseCommit.parse(data);
      },
    );
  };
}

export function bindMcpIssuerPaymentRecordWriter(
  connection: CorePgConnection,
  context: WriterContext,
): PreparedPaymentRecordExecutor {
  return (args) =>
    runLockedWriter(
      connection,
      context,
      args.actor_user,
      args.target_journey,
      args.idempotency_key_value,
      async (lease) => {
        const result = await lease.query(
          `SELECT mcp_oauth_state.mcp_issuer_add_payment_record(
          $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::jsonb,$7::jsonb
        ) AS result`,
          [
            args.actor_user,
            args.target_journey,
            args.target_expense,
            args.idempotency_key_value,
            args.payload_hash_value,
            JSON.stringify(args.payment_value),
            JSON.stringify(args.response_body_value),
          ],
        );
        return { data: result.rows[0]?.result };
      },
    );
}
