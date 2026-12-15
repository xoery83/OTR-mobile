import { createHash } from "node:crypto";
import { checkServerIdentity } from "node:tls";
import type { Duplex } from "node:stream";
import { Client } from "pg";
import { z } from "zod";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";
import {
  measureSourcePdfPhase,
  recordCoreLeaseWait,
  recordCorePool,
  recordSourcePdfTiming,
  sourcePdfRequestDiagnostic,
  sourcePdfTimingStart,
} from "./sourcePdfTiming";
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
export const corePgMaxWaiters = 64;
export const corePgCapacitySchema = z.strictObject({
  connections: z.number().int().min(1).max(12),
  waiters: z.number().int().min(4).max(corePgMaxWaiters),
});
export function createCorePgConnection(
  input: CorePgConfig,
  reuse = false,
  capacity?: z.input<typeof corePgCapacitySchema>,
): CorePgConnection & { close(): Promise<void> } {
  // Sealed Source admission revalidates evidence; the 90s Import request covers FIFO + lease.
  return createOwningPgConnection(input, "otr_trip_core_v2_gateway", {
    idleMs: 5000,
    leaseMs: 60000,
    reuse,
    ...(capacity && { capacity: corePgCapacitySchema.parse(capacity) }),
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
export function createAccountContactEmailPgConnection(input: CorePgConfig) {
  return createOwningPgConnection(input, "otr_account_contact_email_gateway");
}
export function createMcpOperationApprovalPgConnection(input: CorePgConfig) {
  return createOwningPgConnection(input, "otr_mcp_operation_approval_gateway");
}
export function createMcpCandidateConsentPgConnection(input: CorePgConfig, publicBeta = false) {
  const role = publicBeta ? "otr_public_beta_consent_gateway" : "otr_candidate_consent_gateway";
  const owned = createOwningPgConnection(input, role);
  return {
    close: () => owned.close(),
    withLease: ((work, options) => owned.withLease(work, { ...options, queuedAdmission: true })) satisfies CorePgConnection["withLease"],
  };
}
export function createMcpExpenseWriterPgConnection(input: CorePgConfig) {
  return createOwningPgConnection(input, "otr_mcp_expense_writer_gateway");
}
export function createPersonPgConnection(input: CorePgConfig, reuse = false) {
  return createOwningPgConnection(input, "otr_trip_person_command_gateway", {
    idleMs: 5000,
    leaseMs: 30000,
    reuse,
  });
}
const modelTaskConnections = new Map<string, CorePgConnection>();

export function createModelTaskPgConnection(input: CorePgConfig): CorePgConnection {
  const config = configSchema.parse(input);
  const pin = createHash("sha256").update(JSON.stringify(config)).digest("hex");
  let connection = modelTaskConnections.get(pin);
  if (!connection) {
    // The shared DEV workload login has one connection across the Provider adapters.
    const owned = createOwningPgConnection(config, "otr_external_integration_call_gateway");
    connection = {
      withLease: (work, options) => owned.withLease(work, { ...options, queuedAdmission: true }),
    };
    modelTaskConnections.set(pin, connection);
  }
  return connection;
}
function createOwningPgConnection(
  input: CorePgConfig,
  principal:
    | "otr_account_contact_email_gateway"
    | "otr_trip_core_v2_gateway"
    | "otr_trip_person_command_gateway"
    | "otr_trip_source_command_gateway"
    | "otr_trip_create_gateway"
    | "otr_trip_metadata_gateway"
    | "otr_candidate_consent_gateway"
    | "otr_public_beta_consent_gateway"
    | "otr_mcp_operation_approval_gateway"
    | "otr_mcp_expense_writer_gateway"
    | "otr_external_integration_call_gateway",
  budget: {
    idleMs: number;
    leaseMs: number;
    connectMs?: number;
    reuse?: boolean;
    reuseIdleMs?: number;
    capacity?: z.output<typeof corePgCapacitySchema>;
  } = {
    idleMs: 5000,
    leaseMs: 30000,
  },
) {
  const config = configSchema.parse(input);
  type Holder = { started: number; phase: "SETUP" | "SQL" | "APPLICATION" | "RETIRE"; context?: ReturnType<typeof sourcePdfRequestDiagnostic> };
  type Session = { client: Client; retire(): Promise<void>; isRetired(): boolean };
  type Slot = {
    occupied: boolean;
    holder?: Holder;
    idle?: Session;
    closingIdle?: Promise<void>;
    idleTimer?: ReturnType<typeof setTimeout>;
  };
  const slots = Array.from({ length: budget.capacity?.connections ?? 1 }, (): Slot => ({ occupied: false }));
  // With multiple occupied slots, the next releasing request is not known at admission.
  const currentHolder = () => slots.length === 1 ? slots[0].holder : undefined;
  const boundedMs = (value: number) => Math.min(120_000, Math.max(0, Math.trunc(value)));
  function annotate(error: unknown, started: number, observed = currentHolder(), waitMs = boundedMs(Date.now() - started)) {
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
  function discardSlotIdle(slot: Slot) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = undefined;
    const prior = slot.idle;
    slot.idle = undefined;
    if (prior) {
      slot.closingIdle = prior.retire().finally(() => {
        slot.closingIdle = undefined;
      });
    }
    return slot.closingIdle;
  }
  async function discardIdle() {
    await Promise.all(slots.map(discardSlotIdle));
  }
  type Waiter = { wake(slot: Slot): void; reject(error: unknown): void };
  const waiters = new Set<Waiter>();
  function observePool() {
    if (!budget.capacity) return;
    recordCorePool({
      limit: slots.length,
      active: slots.filter((slot) => slot.occupied).length,
      idle: slots.filter((slot) => !slot.occupied && slot.idle && !slot.idle.isRetired()).length,
      waiting: waiters.size,
    });
  }
  async function acquire(queuedAdmission: boolean, started: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const ready = slots.find((slot) => !slot.occupied && slot.idle && !slot.idle.isRetired()) ??
      slots.find((slot) => !slot.occupied);
    if (ready) {
      ready.occupied = true;
      observePool();
      return ready;
    }
    observePool();
    if (
      (principal !== "otr_trip_core_v2_gateway" &&
        !(queuedAdmission &&
          (principal === "otr_trip_create_gateway" || principal === "otr_trip_metadata_gateway" ||
           principal === "otr_external_integration_call_gateway" ||
           principal === "otr_candidate_consent_gateway" ||
           principal === "otr_public_beta_consent_gateway"))) ||
      waiters.size >= (budget.capacity?.waiters ?? 4)
    ) throw annotate(new Error("CORE_CONNECTION_BUSY"), started);
    const holder = currentHolder();
    const queuedBehind = principal === "otr_trip_core_v2_gateway" && holder?.context ? {
      waitersAhead: waiters.size,
      holderRequestId: holder.context.requestId,
      holderAction: holder.context.action,
      holderPhase: holder.phase,
    } : undefined;
    const slot = await new Promise<Slot>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        waiters.delete(waiter);
        signal?.removeEventListener("abort", cancel);
      };
      const waiter: Waiter = {
        wake(next) {
          cleanup();
          resolve(next);
        },
        reject(error) {
          cleanup();
          reject(error);
        },
      };
      const cancel = () => waiter.reject(signal?.reason);
      const timer = setTimeout(() => {
        // Keep the diagnostic count consistent with the released wait slot.
        cleanup();
        reject(annotate(new Error("CORE_CONNECTION_BUSY"), started));
      }, 15_000);
      waiters.add(waiter);
      observePool();
      signal?.addEventListener("abort", cancel, { once: true });
    });
    if (queuedBehind) recordCoreLeaseWait({ ...queuedBehind, waitMs: boundedMs(Date.now() - started) });
    return slot;
  }
  function release(slot: Slot) {
    slot.holder = undefined;
    const next = waiters.values().next().value;
    if (next) next.wake(slot);
    else slot.occupied = false;
    observePool();
  }
  return {
    discardIdle,
    async close() {
      closed = true;
      for (const waiter of waiters) waiter.reject(new Error("CORE_CONNECTION_RETIRED"));
      await discardIdle();
    },
    async withLease<T>(
      work: (lease: CorePgLease) => Promise<T>,
      { queuedAdmission = false, signal }: { queuedAdmission?: boolean; signal?: AbortSignal } = {},
    ) {
      if (closed) throw new Error("CORE_CONNECTION_RETIRED");
      const queuedAt = Date.now();
      const slot = await measureSourcePdfPhase("pg_lease_wait", () => acquire(queuedAdmission, queuedAt, signal));
      if (signal?.aborted) {
        release(slot);
        signal.throwIfAborted();
      }
      const heldTiming = budget.capacity ? sourcePdfTimingStart() : undefined;
      const waitMs = boundedMs(Date.now() - queuedAt);
      const held: Holder = { started: Date.now(), phase: "RETIRE", context: sourcePdfRequestDiagnostic() };
      slot.holder = held;
      const diagnose = (error: unknown) => annotate(error, queuedAt, held, waitMs);
      const prior = slot.idle;
      const reused = prior && !prior.isRetired() ? prior : undefined;
      clearTimeout(slot.idleTimer);
      slot.idleTimer = undefined;
      slot.idle = undefined;
      let session: Session;
      try {
        await slot.closingIdle;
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
        release(slot);
        recordSourcePdfTiming("pg_lease_held", heldTiming, error);
        throw error;
      }
      const { client, retire, isRetired } = session;
      let querying = false;
      let finished = false;
      let failed = false;
      let reusable = false;
      let leaseError: unknown;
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
        leaseError = error;
        diagnose(error);
        throw error;
      } finally {
        held.phase = "RETIRE";
        if (timeout) clearTimeout(timeout);
        if (budget.reuse && !closed && reusable && !isRetired()) {
          slot.idle = session;
          slot.idleTimer = setTimeout(() => discardSlotIdle(slot), budget.reuseIdleMs ?? 15_000);
          slot.idleTimer.unref();
        } else await retire();
        release(slot);
        recordSourcePdfTiming("pg_lease_held", heldTiming, leaseError);
      }
    },
  };
}
