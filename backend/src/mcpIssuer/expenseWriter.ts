import { randomInt } from "node:crypto";
import { z } from "zod";
import { BackendError } from "../app";
import { journeyCurrencyCommitSchema, journeyCurrencyCommitRequestSchema } from "../../../src/data/api/ledgerCurrencyContracts";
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
type JourneyCurrencyRequest = z.infer<typeof journeyCurrencyCommitRequestSchema>;
export type PreparedJourneyCurrencyExecutor = (
  actor: string, tripId: string, operationId: string, input: JourneyCurrencyRequest,
) => Promise<PreparedResult>;

type WriterContext = {
  admit: ManagedWriteAdmission;
  wireBody: unknown;
  signal: AbortSignal;
  resolution?: true;
};

const expenseWriterProcedures = [
  "mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)",
  "mcp_oauth_state.mcp_issuer_add_payment_record(uuid,uuid,uuid,text,text,jsonb,jsonb)",
  "mcp_oauth_state.mcp_issuer_resolve_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)",
  "mcp_oauth_state.mcp_issuer_lock_write_binding(text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint)",
  "mcp_oauth_state.mcp_issuer_lock_write_consent(text,uuid,text,uuid,uuid,text,text,text)",
];

export type ExpenseWriterPlacement = readonly [keyHigh: number, keyLow: number, writerPid: number];

export async function assertMcpIssuerExpenseWriterReady(
  connection: CorePgConnection,
  database: string,
  observesPlacement: (probe: ExpenseWriterPlacement, signal: AbortSignal) => Promise<boolean>,
  journeyCurrency = false,
  selectCurrencyScope?: (lease: CorePgLease) => Promise<void>,
): Promise<void> {
  const signal = AbortSignal.timeout(5000);
  try {
    await connection.withLease(async (lease) => {
      try {
        await lease.query("BEGIN READ ONLY");
        if (selectCurrencyScope) await selectCurrencyScope(lease);
        const { rows } = await lease.query(
          `SELECT session_user = 'otr_mcp_expense_writer_gateway'
            AND current_user = session_user
            AND current_database() = $1
            AND NOT pg_is_in_recovery()
            AND current_setting('default_transaction_read_only') = 'off'
            AND NOT (r.rolsuper OR r.rolbypassrls)
            AND has_schema_privilege('mcp_oauth_state', 'USAGE')
            AND (NOT $3::boolean OR (
              current_setting('otr.mcp_beta.risk_enabled', true) = 'on'
              AND current_setting('otr.mcp_beta.resource', true) = 'https://mcp.xoery.art/mcp'
              AND COALESCE(has_function_privilege('service_role', to_regprocedure(
                'public.ledger_acknowledge_mcp_currency_followup(uuid,uuid)'
              ), 'EXECUTE'), false)
              AND COALESCE(has_function_privilege('service_role', to_regprocedure(
                'public.reconcile_ledger_deterministic_review(uuid,jsonb,jsonb,jsonb)'
              ), 'EXECUTE'), false)
            ))
            AND NOT EXISTS (
              SELECT 1 FROM unnest($2::text[]) AS expected(signature)
              LEFT JOIN pg_proc p ON p.oid = to_regprocedure(expected.signature)
              WHERE p.oid IS NULL OR NOT p.prosecdef
                OR pg_get_userbyid(p.proowner) <> 'postgres'
                OR NOT has_function_privilege(p.oid, 'EXECUTE')
            ) AS ready
          FROM pg_roles r WHERE r.rolname = current_user`,
          [database, journeyCurrency ? [...expenseWriterProcedures,
            "mcp_oauth_state.mcp_issuer_commit_approved_journey_currency(uuid,uuid,uuid,uuid,uuid,jsonb)",
          ] : expenseWriterProcedures, journeyCurrency],
        );
        if (rows.length !== 1 || rows[0].ready !== true)
          throw Error("Expected isolated Expense writer authority is missing.");
        // The two-int keyspace is separate from the canonical Expense bigint locks.
        const keyHigh = randomInt(0, 2 ** 31);
        const keyLow = randomInt(0, 2 ** 31);
        const { rows: [probe] } = await lease.query(
          `SELECT pg_catalog.pg_try_advisory_xact_lock($1::integer, $2::integer) AS acquired,
                  pg_catalog.pg_backend_pid() AS pid`,
          [keyHigh, keyLow],
        );
        if (probe?.acquired !== true || typeof probe.pid !== "number" ||
            !(await observesPlacement([keyHigh, keyLow, probe.pid], signal)))
          throw Error("OAuth state and authority could not verify the Expense writer database.");
        signal.throwIfAborted();
        await lease.query("COMMIT");
      } catch (error) {
        try {
          await lease.query("ROLLBACK");
        } catch {
          lease.retire();
        }
        throw error;
      }
    }, { signal });
  } catch (cause) {
    throw new Error("MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY", { cause });
  }
}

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


export function bindMcpIssuerJourneyCurrencyWriter(
  connection: CorePgConnection,
  consent: Readonly<{ sessionId: string; clientId: string }>,
  context: WriterContext,
  selectCurrencyScope?: (lease: CorePgLease) => Promise<void>,
): PreparedJourneyCurrencyExecutor {
  return (actor, tripId, operationId, input) =>
    runLockedWriter(connection, context, actor, tripId, operationId, async (lease) => {
      if (selectCurrencyScope) await selectCurrencyScope(lease);
      const result = await lease.query(
        `SELECT mcp_oauth_state.mcp_issuer_commit_approved_journey_currency(
          $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::jsonb
        ) AS result`,
        [consent.sessionId, actor, consent.clientId, tripId, operationId, JSON.stringify(input)],
      );
      return { data: journeyCurrencyCommitSchema.parse(result.rows[0]?.result) };
    });
}
