import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

type Phase = {
  count: number;
  totalMs: number;
  maxMs: number;
  failures: Partial<Record<"lock_unavailable" | "query_canceled" | "other", number>>;
  errorCodes?: Record<string, number>;
};
type RemoteSample = { operation: string; elapsedMs: number };
type CoreLeaseWait = {
  waitMs: number;
  waitersAhead: number;
  holderRequestId: string;
  holderAction: string;
  holderPhase: string;
};
const pgCommandPhases = new Set([
  "pg_sql_setup",
  "pg_sql_end",
  "pg_source_scope",
  "pg_source_command",
  "pg_task_command",
  "pg_catalog_command",
]);
const corePgSteps = [
  "session_reset", "session_identity", "transaction_begin", "transaction_principal",
  "scope_bind", "scope_before", "scope_after", "source_actor_lock", "operation_lock",
  "receipt_lookup", "legacy_receipt_lookup", "writer_role", "gateway_role",
  "target_lock", "target_lookup", "trip_lock", "graph_read", "actor_bind",
  "capability_read", "command_scope", "lifecycle_read", "expense_relations", "collection_metadata",
  "persist", "receipt_insert", "read_revision", "commit", "rollback",
] as const;
export type CorePgStep = typeof corePgSteps[number];
const corePgStepLabels: ReadonlySet<string> = new Set(corePgSteps);
type CorePgStepTiming = Pick<Phase, "count" | "totalMs" | "maxMs">;
const remotePhases = new Set([
  "auth",
  "trip_access",
  "pg_connect",
  "pg_catalog_connect",
  "ledger_bootstrap",
  "storage_http",
  "provider_http",
]);
const readFailureCodes = new Set([
  "53300",
  "42501",
  "57014",
  "40001",
  "40P01",
  "25P02",
  "42P01",
  "42703",
  "42883",
  "28P01",
  "08006",
  "57P01",
  "P0001",
  "55P03",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "CORE_CONNECTION_BUSY",
  "CORE_CONNECTION_TIMEOUT",
  "CORE_CONNECTION_RETIRED",
  "CORE_PRINCIPAL_UNAVAILABLE",
  "CORE_TRANSACTION_UNFINISHED",
  "TRIP_CREATE_RESULT_MISMATCH",
  "TRIP_CREATE_CLOSED",
  "TRIP_SUSTAINED_DEV_CLOSED",
]);
const timing = new AsyncLocalStorage<{
  requestId: string;
  action: string;
  readDiagnostic: boolean;
  phases: Map<string, Phase>;
  pgCommandsByStage: Record<string, number>;
  slowestRemote: RemoteSample[];
  coreLeaseWait?: CoreLeaseWait;
  corePool?: { limit: number; active: number; idle: number; waiting: number };
  corePgSteps?: Record<string, CorePgStepTiming>;
}>();

// Server-generated correlation only; never copy caller identifiers or request values.
export function sourcePdfRequestDiagnostic() {
  const active = timing.getStore();
  return active && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(active.requestId)
    ? { requestId: active.requestId, action: active.action }
    : undefined;
}

export function sourcePdfTimingStart() {
  return timing.getStore() ? performance.now() : undefined;
}

export function recordCoreLeaseWait(sample: CoreLeaseWait) {
  const active = timing.getStore();
  if (
    (active?.action === "core-command" || active?.action === "core-receipt") &&
    sample.waitMs > (active.coreLeaseWait?.waitMs ?? 0)
  ) {
    active.coreLeaseWait = sample;
  }
}

export function recordCorePool(sample: { limit: number; active: number; idle: number; waiting: number }) {
  const request = timing.getStore();
  if (!request) return;
  const previous = request.corePool;
  request.corePool = {
    limit: sample.limit,
    active: Math.max(previous?.active ?? 0, sample.active),
    idle: Math.max(previous?.idle ?? 0, sample.idle),
    waiting: Math.max(previous?.waiting ?? 0, sample.waiting),
  };
}

export function recordSourcePdfTiming(
  phase: string,
  start: number | undefined,
  error?: unknown,
  operation?: string,
  coreStep?: CorePgStep,
) {
  if (start === undefined) return;
  const active = timing.getStore();
  if (!active) return;
  const { phases, pgCommandsByStage, slowestRemote } = active;
  const elapsed = performance.now() - start;
  const entry: Phase = phases.get(phase) ?? {
    count: 0,
    totalMs: 0,
    maxMs: 0,
    failures: {},
  };
  entry.count++;
  entry.totalMs += elapsed;
  entry.maxMs = Math.max(entry.maxMs, elapsed);
  if (error !== undefined) {
    const code =
      typeof error === "object" && error !== null && "code" in error && error.code;
    const kind =
      code === "55P03"
        ? "lock_unavailable"
        : code === "57014"
          ? "query_canceled"
          : "other";
    entry.failures[kind] = (entry.failures[kind] ?? 0) + 1;
    if (active.readDiagnostic) {
      const message = error instanceof Error ? error.message : "";
      const category =
        typeof code === "string" && readFailureCodes.has(code)
          ? code
          : error instanceof Error && error.name === "ZodError"
            ? "RESULT_SCHEMA_INVALID"
            : readFailureCodes.has(message)
              ? message
              : [
                    "Connection terminated due to connection timeout",
                    "timeout expired",
                  ].includes(message)
                ? "CONNECT_TIMEOUT"
                : message === "Query read timeout"
                  ? "QUERY_TIMEOUT"
                  : "OTHER";
      entry.errorCodes ??= {};
      entry.errorCodes[category] = (entry.errorCodes[category] ?? 0) + 1;
    }
  }
  phases.set(phase, entry);
  if (pgCommandPhases.has(phase)) {
    const stage =
      phase === "pg_catalog_command"
        ? "catalog"
        : phase === "pg_sql_setup" || phase === "pg_sql_end"
          ? "session"
          : phase === "pg_source_scope"
            ? "source_scope"
            : operation?.startsWith("trip_source_png_operation")
              ? "png"
              : operation?.startsWith("trip_source_pdf_")
                ? "pdf"
                : operation?.startsWith("trip_source_begin_") ||
                    operation?.startsWith("trip_source_find_")
                  ? "run"
                  : phase === "pg_task_command"
                    ? "task"
                    : "source";
    pgCommandsByStage[stage] = (pgCommandsByStage[stage] ?? 0) + 1;
  }
  if (active.action === "core-command" && pgCommandPhases.has(phase)) {
    const label = coreStep ?? operation;
    const step = label && corePgStepLabels.has(label) ? label : "other";
    active.corePgSteps ??= {};
    const measured = active.corePgSteps[step] ??= { count: 0, totalMs: 0, maxMs: 0 };
    measured.count++;
    measured.totalMs += elapsed;
    measured.maxMs = Math.max(measured.maxMs, elapsed);
  }
  const remote = operation ?? (remotePhases.has(phase) ? phase : undefined);
  if (remote && (slowestRemote.length < 5 || elapsed > slowestRemote.at(-1)!.elapsedMs)) {
    slowestRemote.push({ operation: remote, elapsedMs: elapsed });
    slowestRemote.sort((a, b) => b.elapsedMs - a.elapsedMs);
    if (slowestRemote.length > 5) slowestRemote.pop();
  }
}

export function measureSourcePdfPhase<T>(
  phase: string,
  work: () => Promise<T>,
  operation?: string,
  coreStep?: CorePgStep,
): Promise<T> {
  const start = sourcePdfTimingStart();
  if (
    start === undefined ||
    (phase === "pg_read_result" && !timing.getStore()?.readDiagnostic)
  )
    return work();
  return (async () => {
    try {
      const result = await work();
      recordSourcePdfTiming(phase, start, undefined, operation, coreStep);
      return result;
    } catch (error) {
      recordSourcePdfTiming(phase, start, error ?? true, operation, coreStep);
      throw error;
    }
  })();
}

export async function runSourcePdfTimings<T>(
  requestId: string,
  action:
    | "dispatch"
    | "observe-retained"
    | "advance"
    | "start-resume"
    | "material-intake"
    | "run-wake"
    | "core-read"
    | "core-capabilities"
    | "core-command"
    | "core-receipt"
    | "trip-beta-capabilities"
    | "trip-people"
    | "metadata-read"
    | "metadata-write"
    | "parent-receipt-read"
    | "person-write"
    | "person-receipt-read",
  work: () => Promise<T>,
) {
  return timing.run(
    {
      requestId,
      action,
      phases: new Map(),
      pgCommandsByStage: {},
      slowestRemote: [],
      readDiagnostic:
        action.startsWith("core-") ||
        action === "trip-beta-capabilities" ||
        action === "trip-people" ||
        action === "metadata-read" ||
        action === "metadata-write" ||
        action === "parent-receipt-read" ||
        action === "person-write" ||
        action === "person-receipt-read",
    },
    async () => {
      const start = performance.now();
      let status: number | undefined;
      try {
        const response = await work();
        if (response instanceof Response) status = response.status;
        return response;
      } finally {
        try {
          const active = timing.getStore()!;
          const phases = Object.fromEntries(
            Array.from(active.phases, ([phase, value]) => [
              phase,
              {
                ...value,
                totalMs: Math.round(value.totalMs),
                maxMs: Math.round(value.maxMs),
              },
            ]),
          );
          console.info(
            JSON.stringify({
              event: "universal_source_pdf_timing",
              requestId,
              action,
              status,
              totalMs: Math.round(performance.now() - start),
              phases,
              coreLeaseWait: active.coreLeaseWait,
              corePool: active.corePool,
              ...(active.corePgSteps ? {
                corePgSteps: Object.fromEntries(
                  Object.entries(active.corePgSteps).map(([step, { count, totalMs, maxMs }]) =>
                    [step, { count, totalMs: Math.round(totalMs), maxMs: Math.round(maxMs) }],
                  ),
                ),
              } : {}),
              ...(action === "start-resume" ||
              action === "material-intake" ||
              action === "run-wake"
                ? {
                    pgCommands: Object.values(active.pgCommandsByStage).reduce(
                      (sum, count) => sum + count,
                      0,
                    ),
                    pgCommandsByStage: active.pgCommandsByStage,
                    pgSourceTaskConnectionAttempts: phases.pg_connect?.count ?? 0,
                    pgCatalogConnectionsOpened: phases.pg_catalog_connect?.count ?? 0,
                    pgConnectionsOpened:
                      (phases.pg_connect?.count ?? 0) +
                      (phases.pg_catalog_connect?.count ?? 0) -
                      Object.values(phases.pg_connect?.failures ?? {}).reduce(
                        (a, b) => a + b,
                        0,
                      ),
                    slowestRemote: active.slowestRemote.map(
                      ({ operation, elapsedMs }) => ({
                        operation,
                        elapsedMs: Math.round(elapsedMs),
                      }),
                    ),
                  }
                : {}),
            }),
          );
        } catch {
          // Preserve the request result if logging is unavailable.
        }
      }
    },
  );
}
