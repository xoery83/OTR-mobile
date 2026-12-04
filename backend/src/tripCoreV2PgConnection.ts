import { checkServerIdentity } from "node:tls";
import type { Duplex } from "node:stream";
import { Client } from "pg";
import { z } from "zod";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";
import { measureSourcePdfPhase, recordCoreLeaseWait, sourcePdfRequestDiagnostic } from "./sourcePdfTiming";
const configSchema = z.strictObject({
  host: z
    .string()
    .min(1)
    .refine(
      (host) =>
        !/[\s/?#@]/.test(host) &&
        !host.replace(/\.$/, "").toLowerCase().endsWith("pooler.supabase.com"),
    ),
  port: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .refine((port) => port !== 6543),
  database: z.string().min(1),
  password: z.string().min(1),
  ca: z.string().min(1).optional(),
});
export type CorePgConfig = z.input<typeof configSchema>;
export function createCorePgConnection(
  input: CorePgConfig,
  reuse = false,
): CorePgConnection & { close(): Promise<void> } {
  // Sealed Source admission revalidates evidence; the 90s Import request covers FIFO + lease.
  return createOwningPgConnection(input, "otr_trip_core_v2_gateway", {
    idleMs: 5000,
    leaseMs: 60000,
    reuse,
    // Ordinary Core reads in Shared DEV often arrive 28–38s after the previous transaction.
    reuseIdleMs: 45_000,
  });
}
export function createSourcePgConnection(input: CorePgConfig, reuse = false) {
  return createOwningPgConnection(input, "otr_trip_source_command_gateway", {
    idleMs: 5000,
    leaseMs: 30000,
    reuse,
  });
}
// Dormant PDF-only budget: two 15s custody reads + fixed 20s worker, under Native's 90s request.
export function createSourcePdfPgConnection(input: CorePgConfig) {
  return createOwningPgConnection(input, "otr_trip_source_command_gateway", {
    idleMs: 65000,
    leaseMs: 75000,
    // Fresh TLS sessions on the PDF path can exceed the ordinary 3s connect budget.
    connectMs: 5000,
    reuse: true,
  });
}
export function createTripPgConnection(input: CorePgConfig) {
  const connection = createOwningPgConnection(input, "otr_trip_create_gateway");
  return Object.assign(connection, {
    withReadLease<T>(work: (lease: CorePgLease) => Promise<T>) {
      return connection.withLease(work, { queuedAdmission: true });
    },
  });
}
// Explicit isolated V2 composition only; this cannot open SQL/credential gates.
export function createTripMetadataPgConnection(input: CorePgConfig) {
  const connection = createOwningPgConnection(input, "otr_trip_metadata_gateway");
  return Object.assign(connection, {
    withReadLease<T>(work: (lease: CorePgLease) => Promise<T>) {
      return connection.withLease(work, { queuedAdmission: true });
    },
    withManagedUpdateLease<T>(work: (lease: CorePgLease) => Promise<T>) {
      return connection.withLease(work, { queuedAdmission: true });
    },
  });
}
export function createMcpOperationApprovalPgConnection(input: CorePgConfig) {
  return createOwningPgConnection(input, "otr_mcp_operation_approval_gateway");
}
export function createPersonPgConnection(input: CorePgConfig, reuse = false) {
  return createOwningPgConnection(input, "otr_trip_person_command_gateway", {
    idleMs: 5000,
    leaseMs: 30000,
    reuse,
  });
}
export function createModelTaskPgConnection(input: CorePgConfig): CorePgConnection {
  return createOwningPgConnection(input, "otr_external_integration_call_gateway");
}
function createOwningPgConnection(
  input: CorePgConfig,
  principal:
    | "otr_trip_core_v2_gateway"
    | "otr_trip_person_command_gateway"
    | "otr_trip_source_command_gateway"
    | "otr_trip_create_gateway"
    | "otr_trip_metadata_gateway"
    | "otr_mcp_operation_approval_gateway"
    | "otr_external_integration_call_gateway",
  budget: {
    idleMs: number;
    leaseMs: number;
    connectMs?: number;
    reuse?: boolean;
    reuseIdleMs?: number;
  } = {
    idleMs: 5000,
    leaseMs: 30000,
  },
) {
  const config = configSchema.parse(input);
  let occupied = false;
  let holder: { started: number; phase: "SETUP" | "SQL" | "APPLICATION" | "RETIRE"; context?: ReturnType<typeof sourcePdfRequestDiagnostic> } | undefined;
  const boundedMs = (value: number) => Math.min(120_000, Math.max(0, Math.trunc(value)));
  function annotate(error: unknown, started: number, observed = holder, waitMs = boundedMs(Date.now() - started)) {
    if (error instanceof Error && !Object.hasOwn(error, "coreLeaseDiagnostic")) {
      try {
        Object.defineProperty(error, "coreLeaseDiagnostic", { value: {
          waitMs,
          waiterCount: waiters.size,
          ...(observed ? { holderAgeMs: boundedMs(Date.now() - observed.started), holderPhase: observed.phase, ...(observed.context ? { holderRequestId: observed.context.requestId, holderAction: observed.context.action } : {}) } : {}),
        } });
      } catch { /* Diagnostics must never change the original failure. */ }
    }
    return error;
  }
  let closed = false;
  let idle: { client: Client; retire(): Promise<void>; isRetired(): boolean } | undefined;
  let closingIdle: Promise<void> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function discardIdle() {
    clearTimeout(idleTimer);
    idleTimer = undefined;
    const prior = idle;
    idle = undefined;
    if (prior) {
      closingIdle = prior.retire().finally(() => {
        closingIdle = undefined;
      });
    }
    return closingIdle;
  }
  const waiters = new Set<() => void>();
  // The Core principal has one connection. Keep contention bounded and reset any reused session.
  async function acquire(queuedAdmission: boolean, started: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!occupied) {
      occupied = true;
      return;
    }
    if (
      (principal !== "otr_trip_core_v2_gateway" &&
        !(queuedAdmission &&
          (principal === "otr_trip_create_gateway" || principal === "otr_trip_metadata_gateway"))) ||
      waiters.size >= 4
    ) throw annotate(new Error("CORE_CONNECTION_BUSY"), started);
    const queuedBehind = principal === "otr_trip_core_v2_gateway" && holder?.context ? {
      waitersAhead: waiters.size,
      holderRequestId: holder.context.requestId,
      holderAction: holder.context.action,
      holderPhase: holder.phase,
    } : undefined;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        waiters.delete(wake);
        signal?.removeEventListener("abort", cancel);
      };
      const wake = () => {
        cleanup();
        resolve();
      };
      const cancel = () => {
        cleanup();
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(annotate(new Error("CORE_CONNECTION_BUSY"), started));
      }, 15_000);
      waiters.add(wake);
      signal?.addEventListener("abort", cancel, { once: true });
    });
    if (queuedBehind) recordCoreLeaseWait({ ...queuedBehind, waitMs: boundedMs(Date.now() - started) });
  }
  function release() {
    const next = waiters.values().next().value;
    if (next) next();
    else occupied = false;
  }
  return {
    discardIdle,
    async close() {
      closed = true;
      await discardIdle();
    },
    async withLease<T>(
      work: (lease: CorePgLease) => Promise<T>,
      { queuedAdmission = false, signal }: { queuedAdmission?: boolean; signal?: AbortSignal } = {},
    ) {
      if (closed) throw new Error("CORE_CONNECTION_RETIRED");
      const queuedAt = Date.now();
      await measureSourcePdfPhase("pg_lease_wait", () => acquire(queuedAdmission, queuedAt, signal));
      if (signal?.aborted) {
        release();
        signal.throwIfAborted();
      }
      const waitMs = boundedMs(Date.now() - queuedAt);
      const held: NonNullable<typeof holder> = { started: Date.now(), phase: "RETIRE", context: sourcePdfRequestDiagnostic() };
      holder = held;
      const diagnose = (error: unknown) => annotate(error, queuedAt, held, waitMs);
      const prior = idle;
      const reused = prior && !prior.isRetired() ? prior : undefined;
      clearTimeout(idleTimer);
      idleTimer = undefined;
      idle = undefined;
      let session: NonNullable<typeof reused>;
      try {
        await closingIdle;
        if (!reused) await prior?.retire();
        if (closed) throw new Error("CORE_CONNECTION_RETIRED");
        held.phase = "SETUP";
        if (reused) session = reused;
        else {
          const client = new Client({
            ...config,
            user: principal,
            connectionTimeoutMillis: budget.connectMs ?? 3000,
            query_timeout: 5000,
            ssl: {
              rejectUnauthorized: true,
              ...(config.ca ? { ca: config.ca } : {}),
              checkServerIdentity: (_host, certificate) =>
                checkServerIdentity(config.host, certificate),
            },
            options: `-c statement_timeout=5000 -c lock_timeout=1000 -c idle_in_transaction_session_timeout=${budget.idleMs}`,
          });
          let ending: Promise<void> | undefined;
          const retire = () => {
            if (ending) return ending;
            (
              client as Client & { connection?: { stream?: Duplex } }
            ).connection?.stream?.destroy();
            ending = client.end().catch(() => {});
            return ending;
          };
          client.on("error", retire);
          session = { client, retire, isRetired: () => ending !== undefined };
        }
      } catch (error) {
        diagnose(error);
        held.phase = "RETIRE";
        await reused?.retire();
        if (holder === held) holder = undefined;
        release();
        throw error;
      }
      const { client, retire, isRetired } = session;
      let querying = false;
      let finished = false;
      let failed = false;
      let reusable = false;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            const error = diagnose(new Error("CORE_CONNECTION_TIMEOUT"));
            retire();
            reject(error);
          }, budget.leaseMs);
        });
        const operation = async () => {
          if (reused)
            await measureSourcePdfPhase("pg_sql_setup", () =>
              client.query("DISCARD ALL"),
              "session_reset",
            );
          else {
            await measureSourcePdfPhase("pg_connect", () => client.connect());
            if (isRetired()) throw new Error("CORE_CONNECTION_RETIRED");
            const identity = (
              await measureSourcePdfPhase("pg_sql_setup", () =>
                client.query(
                  "SELECT session_user AS principal,current_user AS role,pg_is_in_recovery() AS recovery",
                ),
                "session_identity",
              )
            ).rows;
            if (
              identity.length !== 1 ||
              identity[0].principal !== principal ||
              identity[0].role !== principal ||
              identity[0].recovery !== false
            )
              throw new Error("CORE_PRINCIPAL_UNAVAILABLE");
          }
          signal?.throwIfAborted();
          held.phase = "APPLICATION";
          const lease = {
            retire() {
              held.phase = "RETIRE";
              return retire();
            },
            ...(budget.reuse && principal === "otr_trip_source_command_gateway"
              ? { verifiedSourceSession: true as const } : {}),
            async query(
              sql: string,
              parameters: readonly unknown[] = [],
              timingStep?: Parameters<CorePgLease["query"]>[2],
              setupResult = false,
            ) {
              if (isRetired() || querying || finished)
                throw new Error("CORE_CONNECTION_RETIRED");
              querying = true;
              held.phase = "SQL";
              try {
                const phase = sql.startsWith(
                  "SELECT public.trip_source_universal_pdf_enter(",
                )
                  ? "pg_source_scope"
                  : sql.startsWith("SELECT public.")
                    ? principal === "otr_external_integration_call_gateway" ? "pg_task_command" : "pg_source_command"
                    : sql === "COMMIT" || sql === "ROLLBACK"
                      ? "pg_sql_end"
                      : "pg_sql_setup";
                const rpc = /^SELECT public\.((?:trip_source_|universal_import_|external_integration_|model_task_)[a-z_0-9]{1,64})\(/.exec(sql)?.[1];
                const pngAction = parameters[2];
                const operation =
                  rpc === "trip_source_png_operation" && typeof pngAction === "string" &&
                  /^(STATUS|REGISTER|BEGIN|RECONCILE|UNKNOWN|FINALIZE|EXEC_(CLAIM|ATTACH|ADVANCE|TERMINAL|RELEASE|CLEANED))$/.test(pngAction)
                    ? rpc + "." + pngAction
                    : rpc ?? phase;
                const result = await measureSourcePdfPhase(
                  phase, () => client.query(sql, [...parameters]), operation, timingStep,
                );
                if (isRetired()) throw new Error("CORE_CONNECTION_RETIRED");
                if (sql === "COMMIT" || sql === "ROLLBACK") finished = true;
                if (setupResult) {
                  const last = Array.isArray(result) ? result.at(-1) : undefined;
                  return { rows: last?.command === "SELECT" ? last.rows : [] };
                }
                return { rows: result.rows };
              } catch (error) {
                diagnose(error);
                failed = true;
                if (
                  (error as { message?: string }).message?.includes("Query read timeout")
                )
                  retire();
                throw error;
              } finally {
                querying = false;
                if (!isRetired()) held.phase = "APPLICATION";
              }
            },
          } satisfies CorePgLease;
          const result = await measureSourcePdfPhase(
            "pg_read_result",
            () => work(principal === "otr_trip_core_v2_gateway" ? {
              ...lease,
              queryTransactionSetup: (sql) => lease.query(sql, [], "transaction_begin", true),
            } : lease),
          );
          if (!finished || isRetired()) throw new Error("CORE_TRANSACTION_UNFINISHED");
          reusable = !failed;
          return result;
        };
        return await Promise.race([operation(), deadline]);
      } catch (error) {
        diagnose(error);
        throw error;
      } finally {
        held.phase = "RETIRE";
        if (timeout) clearTimeout(timeout);
        if (budget.reuse && !closed && reusable && !isRetired()) {
          idle = session;
          idleTimer = setTimeout(discardIdle, budget.reuseIdleMs ?? 15_000);
          idleTimer.unref();
        } else await retire();
        if (holder === held) holder = undefined;
        release();
      }
    },
  };
}
