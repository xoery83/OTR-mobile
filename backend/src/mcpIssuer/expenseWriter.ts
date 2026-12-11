import { BackendError } from "../app";
import type { ManagedWriteAdmission } from "../managedWriteAdmission";
import type { CorePgConnection } from "../tripCoreV2PgStorage";
import type { ExpenseCommandRequest } from "../../../src/data/api/ledgerMutationContracts";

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
export type PreparedExpenseExecutor = (args: PreparedExpenseWrite) => Promise<{
  data: unknown;
  error: { message: string; code?: string } | null;
}>;

export function bindMcpIssuerExpenseWriter(
  connection: CorePgConnection,
  context: {
    admit: ManagedWriteAdmission;
    wireBody: unknown;
    signal: AbortSignal;
  },
): PreparedExpenseExecutor {
  return async (args) => {
    context.signal.throwIfAborted();
    if (args.resolution_value !== null)
      throw new BackendError(403, "MCP_EXPENSE_WRITER_CONTEXT_INVALID", "Expense approval context is invalid.");
    return connection.withLease(async (lease) => {
      await lease.query("BEGIN");
      try {
        if (!(await context.admit(args.actor_user, {
          tripId: args.target_journey,
          operationId: args.envelope_value.idempotencyKey,
        }, context.wireBody, lease)))
          throw new BackendError(401, "MCP_WRITE_ADMISSION_DENIED", "The MCP authorization is no longer valid.");

        let data: unknown;
        try {
          const result = await lease.query(
            `SELECT mcp_oauth_state.mcp_issuer_execute_typed_expense(
              $1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::text,$6::bigint,$7::jsonb,$8::text,$9::jsonb,$10::jsonb
            ) AS result`,
            [
              args.actor_user, args.target_journey, args.target_expense,
              JSON.stringify(args.envelope_value), args.reason_value, args.prepared_revision,
              args.historical_base_value === null ? null : JSON.stringify(args.historical_base_value),
              args.eligibility_value, JSON.stringify(args.response_body_value),
              args.rate_snapshot_value === null ? null : JSON.stringify(args.rate_snapshot_value),
            ],
          );
          data = result.rows[0]?.result;
        } catch (error) {
          const pg = error as { code?: string; message?: string };
          if (!pg.code || !pg.message) throw error;
          // The command raised. Preserve its established SQLSTATE and let the caller map it.
          await lease.query("ROLLBACK").catch(() => lease.retire());
          return { data: null, error: { code: pg.code, message: pg.message } };
        }
        if (data == null)
          throw new BackendError(503, "MCP_EXPENSE_RECEIPT_UNAVAILABLE", "The Expense writer returned no receipt.");
        await lease.query("COMMIT");
        return { data, error: null };
      } catch (error) {
        // A commit failure is not a typed pre-commit CAS rejection.
        await lease.query("ROLLBACK").catch(() => lease.retire());
        throw error;
      }
    }, { signal: context.signal });
  };
}
