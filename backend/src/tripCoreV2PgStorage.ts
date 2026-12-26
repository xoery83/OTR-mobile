import {
  canWriteFlightJourney,
  readReviewedP1Gate,
  readCoreGate,
  type CoreGateMode,
} from "./tripSustainedGate";
import { isReviewedP1Gate, normalManualCapabilities } from "./tripNormalP1Policy";
import {
  CoreInstructionScopeError,
  resolveCoreInstructionParentForSubmit,
} from "../../src/domain/trip/tripCoreInstructionParent";
import { randomUUID } from "node:crypto";
import {
  coreAuthoredAppleSelectionSchema,
  coreUuid,
  coreTableSchemas,
  coreKindTables,
  type CoreKind,
  type CoreTable,
} from "../../src/domain/trip/tripCoreV2";
import {
  coreTableKeys,
  coreMirrorKey,
  validateCoreGraph,
} from "../../src/domain/trip/tripCoreV2Graph";
import {
  emptyCoreGraph,
  coreCanRead,
  type CoreGraph,
  type CoreActor,
  type CoreMutation,
  type VerifiedPrivateDocumentCustody,
  type CoreRow,
} from "../../src/domain/trip/tripCoreV2Mutation";
import { canonicalCoreJson, type Json } from "../../src/domain/trip/tripCoreV2Json";
import { coreLifecycleGraphHash } from "../../src/domain/trip/tripCoreV2Lifecycle";
import { validateCoreReceipt } from "../../src/domain/trip/tripCoreV2Receipt";
import {
  validateCoreCommand,
  coreCommandLockRolledBackCode,
  isNormalImportCoreCommand,
  isNormalManualCoreCommand,
  isManualItemDocumentUnlink,
  isManualDocumentTitleEdit,
} from "../../src/domain/trip/tripCoreV2Commands";
import { coreHashValue } from "../../src/domain/trip/tripCoreV2Read";
import type {
  CoreCommand,
  CoreCommandName,
} from "../../src/domain/trip/tripCoreV2Commands";
import {
  coreReceiptStatus,
  type CoreCommandStorage,
  type CoreCommandTransaction,
} from "./tripCoreV2Commands";
import type { ImportHash } from "../../src/domain/trip/flightImportReview";
import { readCoreLifecycleState } from "./tripCoreLifecycleState";
import { readCoreExpenseRelations } from "./tripCoreExpenseRelations";
import { verifyCoreExpenseLink } from "./tripCoreExpenseLink";
import type { CorePgStep } from "./sourcePdfTiming";
export type CorePgLease = {
  // Dedicated Source adapter verified the principal and started with a clean, idle session.
  verifiedSourceSession?: true;
  retire(): void;
  query(sql: string, parameters?: readonly unknown[], timingStep?: CorePgStep): Promise<{ rows: CoreRow[] }>;
  queryTransactionSetup?(sql: string): Promise<{ rows: CoreRow[] }>;
};
export type CorePgConnection = {
  withLease<T>(work: (lease: CorePgLease) => Promise<T>, options?: { signal?: AbortSignal }): Promise<T>;
};
export type CorePgAdmission = {
  audit?(
    lease: CorePgLease,
    actor: CoreActor,
    command: CoreCommand,
    intentSha256: string,
  ): Promise<
    Pick<
      import("../../src/domain/trip/tripCoreV2Receipt").CoreReceipt["audit"],
      "evidenceRefs" | "authorizationRefs"
    >
  >;
  verify(
    lease: CorePgLease,
    actor: CoreActor,
    command: CoreCommand,
    intentSha256: string,
    graph: CoreGraph,
  ): Promise<void | VerifiedPrivateDocumentCustody>;
  canReadSourceReceipt(
    lease: CorePgLease,
    actor: CoreActor,
    operationId: string,
  ): Promise<boolean>;
  canReadAudit?(
    lease: CorePgLease,
    actor: CoreActor,
    receipt: import("../../src/domain/trip/tripCoreV2Receipt").CoreReceipt,
  ): Promise<boolean>;
  canReadOriginal(
    lease: CorePgLease,
    actor: CoreActor,
    document: CoreRow,
  ): Promise<boolean>;
};
const quoted = (value: string) => '"' + value + '"';
const json = (value: unknown) => canonicalCoreJson(value as Json);
const normalized = (row: CoreRow) => {
  const fact = { ...row };
  for (const [key, value] of Object.entries(fact))
    if (
      typeof value === "string" &&
      (key.endsWith("_at") ||
        key.endsWith("_instant") ||
        ["instant", "planned_start", "planned_end"].includes(key))
    )
      fact[key] = value.replace(/\+00:00$/, "Z");
  const fraction = (value: unknown, precision: unknown) => {
    if (typeof value !== "string" || typeof precision !== "number") return value;
    const match = /^(.*\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:\d\d)?$/.exec(value);
    if (!match) throw new Error("INVALID_CLOCK_PRECISION");
    const digits = match[2] ?? "",
      size = Math.max(0, precision);
    if (
      !Number.isInteger(precision) ||
      precision < -1 ||
      precision > 6 ||
      /[1-9]/.test(digits.slice(size))
    )
      throw new Error("INVALID_CLOCK_PRECISION");
    return (
      match[1] +
      (size ? "." + digits.slice(0, size).padEnd(size, "0") : "") +
      (match[3] ?? "")
    );
  };
  for (const prefix of ["", "start_", "end_"]) {
    fact[prefix + "local_time"] = fraction(
      fact[prefix + "local_time"],
      fact[prefix + "clock_precision"],
    );
    const precision = fact[prefix + "source_instant_precision"];
    fact[prefix + "source_instant"] = fraction(
      fact[prefix + "source_instant"],
      precision,
    );
    const instant = prefix ? "planned_" + prefix.slice(0, -1) : "instant";
    if (fact[prefix + "basis"] === "SOURCE_INSTANT")
      fact[instant] = fraction(fact[instant], precision);
    else fact[instant] = fraction(fact[instant], fact[prefix + "clock_precision"]);
  }
  if (fact.identity_state === null) delete fact.identity_state;
  // Keep the exact finite physical shape; missing tuple members are not invented.
  return Object.fromEntries(
    Object.entries(fact).filter(([, value]) => value !== undefined),
  );
};
const columns = (table: CoreTable) => Object.keys(coreTableSchemas[table].shape);
const physical = (table: CoreTable, column: string) =>
  table === "expense_links" && column === "type" ? "link_type" : column;
const projection = (table: CoreTable) =>
  columns(table)
    .map((k) => `${quoted(physical(table, k))} AS ${quoted(k)}`)
    .join(",");
const coreGraphTables = (flightJourney: boolean) =>
  (Object.keys(coreTableSchemas) as CoreTable[]).filter(
    (table) =>
      table !== "expense_links" && (table !== "trip_flight_journeys" || flightJourney),
  );

function coreGraphReadSql(tables: CoreTable[], limit: 0 | 20001): string {
  const reads = tables.map((table) => {
    const legacy = table === "itinerary_events" || table === "itinerary_reservations";
    return `SELECT '${table}'::text AS core_table,to_jsonb(facts) AS fact FROM (SELECT ${projection(table)} FROM public.${quoted(table)} WHERE trip_id=$1::uuid${legacy ? " AND business_contract_version=2" : ""} LIMIT 20001) facts`;
  });
  return `SELECT * FROM (${reads.join(" UNION ALL ")}) core_graph LIMIT ${limit}`;
}

export async function probeCorePgGraphShape(lease: CorePgLease): Promise<void> {
  // Resolve the same columns and SELECT permissions under the real writer role.
  // LIMIT 0 returns no business data and needs no actor context.
  await lease.query(coreGraphReadSql(coreGraphTables(false), 0), [null], "graph_read");
}

const erasedItineraryOwner = "00000000-0000-0000-0000-000000000000";

export function projectCorePgItemOwner(row: CoreRow): CoreRow {
  return row.owner_account_id === null
    ? { ...row, owner_account_id: erasedItineraryOwner }
    : row;
}

export async function readCorePgGraph(
  lease: CorePgLease,
  trip: string,
  flightJourney = false,
): Promise<CoreGraph> {
  const graph = emptyCoreGraph();
  const tables = coreGraphTables(flightJourney);
  // One bounded SQL snapshot keeps repeated Source projection inside the owning lease deadline.
  const rows = (
    await lease.query(coreGraphReadSql(tables, 20001), [trip], "graph_read")
  ).rows;
  if (rows.length > 20000) throw new Error("CORE_READ_RESOURCE_LIMIT");
  for (const row of rows) {
    const table = row.core_table as (typeof tables)[number];
    if (!tables.includes(table)) throw new Error("CORE_READ_TABLE_MISMATCH");
    const fact = normalized(row.fact as CoreRow);
    graph[table].push(
      coreTableSchemas[table].parse(
        table === "itinerary_events" ? projectCorePgItemOwner(fact) : fact,
      ) as CoreRow,
    );
  }
  return validateCoreGraph(graph, trip);
}
export function assertBoundCorePgActor(row: CoreActor | undefined, actor: string, trip: string): CoreActor {
  if (
    !row ||
    actor === erasedItineraryOwner ||
    row.accountId !== actor ||
    row.tripId !== trip
  ) throw new Error("CORE_PERSON_BINDING_INVALID");
  return row;
}

export async function lockCorePgActor(
  lease: CorePgLease,
  actor: string,
  trip: string,
): Promise<CoreActor> {
  const row = (
    await lease.query(
      "SELECT public.trip_core_lock_actor_scope($1::uuid,$2::uuid) AS actor",
      [actor, trip],
    )
  ).rows[0]?.actor as CoreActor | undefined;
  return assertBoundCorePgActor(row, actor, trip);
}
async function persist(lease: CorePgLease, before: CoreGraph, mutation: CoreMutation) {
  for (const table of Object.keys(coreTableSchemas) as CoreTable[]) {
    const tripColumn = table === "expense_links" ? "journey_id" : "trip_id";
    const old = new Map(before[table].map((r) => [coreMirrorKey(table, r), r]));
    const current = new Map(
      mutation.graph[table].map((r) => [coreMirrorKey(table, r), r]),
    );
    // A P5 service rekey keeps its physical provenance columns on the same row.
    if (table === "itinerary_transport_services")
      for (const [key, row] of current)
        if (
          !old.has(key) &&
          mutation.graph.itinerary_events.some(
            (event) => event.id === row.event_id && event.experience_family === "P5",
          )
        ) {
          const previous = [...old.entries()].find(
            ([, value]) => value.event_id === row.event_id,
          );
          if (previous) {
            old.delete(previous[0]);
            old.set(key, previous[1]);
          }
        }
    for (const [key, row] of old)
      if (!current.has(key)) {
        if (Object.values(coreKindTables).includes(table as never))
          throw new Error("CORE_PHYSICAL_DELETE_FORBIDDEN");
        const fields = coreTableKeys[table];
        await lease.query(
          `DELETE FROM public.${quoted(table)} WHERE ${fields.map((k, i) => `${quoted(k)}=$${i + 1}`).join(" AND ")} AND ${tripColumn}=$${fields.length + 1}::uuid`,
          [...fields.map((k) => row[k]), row[tripColumn]],
          "persist",
        );
      }
    const newParticipants: CoreRow[] = [];
    for (const [key, row] of current) {
      const previous = old.get(key);
      if (previous && json(previous) === json(row)) continue;
      const erasedOwner =
        table === "itinerary_events" &&
        row.owner_account_id === erasedItineraryOwner;
      if (erasedOwner && previous?.owner_account_id !== erasedItineraryOwner)
        throw new Error("CORE_ERASED_OWNER_IMMUTABLE");
      if (table === "trip_item_participants" && !previous) {
        newParticipants.push(row);
        continue;
      }
      const fields = columns(table).filter(
          (k) =>
            !(
              table === "itinerary_transport_services" &&
              k === "identity_state" &&
              row.identity_state === undefined &&
              previous?.identity_state === undefined
            ),
        ),
        values = fields.map((k) => row[k] ?? null);
      // pg arrays/objects must be JSON text for finite JSONB columns, not PostgreSQL array literals.
      for (let i = 0; i < values.length; i++)
        if (values[i] !== null && typeof values[i] === "object")
          values[i] = json(values[i]);
      if (previous) {
        if (table === "expense_links") throw new Error("INVALID_LINK");
        const keys = coreTableKeys[table],
          updates = fields.filter(
            (k) =>
              !keys.includes(k) ||
              (table === "itinerary_transport_services" &&
                k === "service_key" &&
                previous[k] !== row[k]),
          );
        await lease.query(
          `UPDATE public.${quoted(table)} SET ${updates.map((k, i) => `${quoted(k)}=$${i + 1}`).join(",")} WHERE ${keys.map((k, i) => `${quoted(k)}=$${updates.length + i + 1}`).join(" AND ")} AND trip_id=$${updates.length + keys.length + 1}::uuid`,
          [
            ...updates.map((k) => {
              const v =
                erasedOwner && k === "owner_account_id" ? null : row[k] ?? null;
              return v !== null && typeof v === "object" ? json(v) : v;
            }),
            ...keys.map((k) => previous[k]),
            row.trip_id,
          ],
          "persist",
        );
      } else {
        const names = fields.map((k) => physical(table, k));
        if (table === "itinerary_transport_services") {
          names.push("provenance_refs");
          values.push("{}");
        }
        await lease.query(
          `INSERT INTO public.${quoted(table)}(${names.map(quoted).join(",")}) VALUES(${names.map((_, i) => `$${i + 1}`).join(",")})`,
          values,
          "persist",
        );
      }
    }
    if (newParticipants.length) {
      await lease.query(
        'INSERT INTO public."trip_item_participants" ("trip_id","item_id","person_id","active") SELECT * FROM unnest($1::uuid[],$2::uuid[],$3::uuid[],$4::boolean[])',
        [
          newParticipants.map((row) => row.trip_id),
          newParticipants.map((row) => row.item_id),
          newParticipants.map((row) => row.person_id),
          newParticipants.map((row) => row.active),
        ],
        "persist",
      );
    }
  }
}
const corePgPrincipalQuery = "SELECT session_user AS principal,current_user AS role";
function requireCorePgPrincipal(identity: CoreRow | undefined) {
  if (
    identity?.principal !== "otr_trip_core_v2_gateway" ||
    identity.role !== "otr_trip_core_v2_gateway"
  )
    throw new Error("CORE_PRINCIPAL_UNAVAILABLE");
}
async function assertCorePgPrincipal(lease: CorePgLease) {
  requireCorePgPrincipal((await lease.query(corePgPrincipalQuery, [], "transaction_principal")).rows[0]);
}

export type CorePgTransactionContext = Readonly<{
  storage: CoreCommandStorage;
  lease: CorePgLease;
}>;

export class CoreCommandLockRolledBackError extends Error {
  readonly code = "55P03";
  constructor(cause: unknown) {
    super(coreCommandLockRolledBackCode, { cause });
  }
}

// Backend-internal composition only; this adds no principal, capability or publisher grant.
export function withCorePgStorageTransaction<T>(
  connection: CorePgConnection,
  hash: ImportHash,
  work: (context: CorePgTransactionContext) => Promise<T>,
  admission?: CorePgAdmission,
  gateMode?: CoreGateMode,
  reportCommandLockRollback = false,
): Promise<T> {
  return connection.withLease(async (lease) => {
    let began = false;
    let committing = false;
    const state = {
      active: true,
      queries: 0,
      busy: false,
      failure: null as { cause: unknown } | null,
    };
    function assertActive() {
      if (!state.active) throw Error("CORE_TRANSACTION_RELEASED");
    }
    function observed<T>(promise: Promise<T>): Promise<T> {
      void promise.catch((cause: unknown) => {
        state.failure ??= { cause };
      });
      return promise;
    }
    const scopedLease: CorePgLease = {
      retire() {
        assertActive();
        state.failure ??= { cause: Error("CORE_CONNECTION_RETIRED") };
        lease.retire();
      },
      query(sql, parameters, timingStep) {
        return observed(
          (async () => {
            assertActive();
            // Trusted Backend SQL only: fail on accidental inner transaction ownership, never suppress it.
            if (
              /^(?:BEGIN|START\s+TRANSACTION|PREPARE\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE)\b/i.test(
                sql.trimStart(),
              ) ||
              /;|--|\/\*/.test(sql)
            )
              throw Error("CORE_TRANSACTION_OWNER_REQUIRED");
            state.queries++;
            try {
              const result = await lease.query(sql, parameters, timingStep);
              assertActive();
              return result;
            } finally {
              state.queries--;
            }
          })(),
        );
      },
    };
    const inner = createCorePgStorageOnLease(scopedLease, hash, admission, gateMode);
    const storage: CoreCommandStorage = {
      withLockedCommand(scope, commandWork) {
        return observed(
          (async () => {
            assertActive();
            if (state.busy) throw Error("CORE_TRANSACTION_COMMAND_BUSY");
            state.busy = true;
            try {
              return await inner.withLockedCommand(scope, async (tx) => {
                let active = true,
                  pending = 0;
                const scopedTx = new Proxy(tx, {
                  get(target, key, receiver) {
                    const value: unknown = Reflect.get(target, key, receiver);
                    if (typeof value !== "function") return value;
                    return (...args: unknown[]) =>
                      observed(
                        (async () => {
                          assertActive();
                          if (!active) throw Error("CORE_COMMAND_RELEASED");
                          pending++;
                          try {
                            return await Reflect.apply(value, target, args);
                          } finally {
                            pending--;
                          }
                        })(),
                      );
                  },
                });
                try {
                  const result = await commandWork(scopedTx);
                  if (pending) throw Error("CORE_TRANSACTION_WORK_PENDING");
                  return result;
                } finally {
                  active = false;
                }
              });
            } finally {
              state.busy = false;
            }
          })(),
        );
      },
    };
    try {
      // A later SET may fail after BEGIN has reached PostgreSQL.
      began = true;
      const setup = "BEGIN ISOLATION LEVEL READ COMMITTED; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'; SET LOCAL TIME ZONE 'UTC'";
      if (lease.queryTransactionSetup) {
        const result = await lease.queryTransactionSetup(setup + "; " + corePgPrincipalQuery);
        requireCorePgPrincipal(result.rows[0]);
      } else {
        await lease.query(setup, [], "transaction_begin");
        await assertCorePgPrincipal(lease);
      }
      const result = await work(Object.freeze({ storage, lease: scopedLease }));
      if (state.busy || state.queries) throw Error("CORE_TRANSACTION_WORK_PENDING");
      if (state.failure) throw state.failure.cause;
      state.active = false;
      committing = true;
      await lease.query("COMMIT", [], "commit");
      began = false;
      return result;
    } catch (error) {
      state.active = false;
      let rolledBack = false;
      if (began) {
        try {
          await lease.query("ROLLBACK", [], "rollback");
          rolledBack = true;
        } catch {
          lease.retire();
        }
      }
      if (reportCommandLockRollback && rolledBack && !committing &&
          (error as { code?: unknown } | null)?.code === "55P03")
        throw new CoreCommandLockRolledBackError(error);
      throw error;
    } finally {
      state.active = false;
    }
  });
}

// Internal only; these IDs are not an authorized private-channel message.
export type CoreCommittedChange = Readonly<{
  actorAccountId: string;
  tripId: string;
  operationId: string;
}>;
// The normal single-command port retains its public behavior and owns one transaction.
export function createCorePgStorage(
  connection: CorePgConnection,
  hash: ImportHash,
  admission?: CorePgAdmission,
  gateMode?: CoreGateMode,
  onCommitted?: (change: CoreCommittedChange) => void | Promise<void>,
): CoreCommandStorage {
  return {
    async withLockedCommand(scope, work) {
      coreUuid.parse(scope.actorAccountId);
      coreUuid.parse(scope.tripId);
      coreUuid.parse(scope.operationId);
      let applied = false;
      const result = await withCorePgStorageTransaction(
        connection,
        hash,
        // Single-command rejection receipts keep their established catch/commit behavior.
        ({ lease }) =>
          createCorePgStorageOnLease(lease, hash, admission, gateMode).withLockedCommand(
            scope,
            onCommitted
              ? (tx) =>
                  work({
                    ...tx,
                    async commit(...args) {
                      const id = await tx.commit(...args);
                      if (args[1].outcome === "APPLIED") applied = true;
                      return id;
                    },
                  })
              : work,
          ),
        admission,
        gateMode,
        true,
      );
      if (applied && onCommitted) {
        // A hint must neither hold the single PG lease nor invalidate its durable receipt.
        try {
          void Promise.resolve(
            onCommitted(
              Object.freeze({
                actorAccountId: scope.actorAccountId,
                tripId: scope.tripId,
                operationId: scope.operationId,
              }),
            ),
          ).catch(() => undefined);
        } catch {
          // Existing lawful Pull recovers a lost hint.
        }
      }
      return result;
    },
  };
}

function createCorePgStorageOnLease(
  lease: CorePgLease,
  hash: ImportHash,
  admission?: CorePgAdmission,
  gateMode?: CoreGateMode,
): CoreCommandStorage {
  return {
    async withLockedCommand(scope, work) {
      coreUuid.parse(scope.actorAccountId);
      coreUuid.parse(scope.tripId);
      coreUuid.parse(scope.operationId);
      const identity = (
        await lease.query(
          `WITH scope_identity AS MATERIALIZED (
            SELECT session_user AS principal,current_user AS role,
              to_jsonb(transaction_timestamp()) AS instant,
              set_config('otr.core.actor',$1,true) AS bound_actor,
              set_config('otr.core.trip',$2,true) AS bound_trip,
              set_config('otr.core.operation',$3,true) AS bound_operation,
              CASE WHEN $4::text IS NOT NULL
                THEN set_config('otr.core.manual_compat',$4,true)
              END AS bound_compat
            WHERE session_user='otr_trip_core_v2_gateway' AND current_user='otr_trip_core_v2_gateway'
          ), checked AS MATERIALIZED (
            SELECT principal,role,instant,bound_actor,bound_trip,
              public.trip_core_finite_scope_allowed(bound_actor::uuid,bound_trip::uuid) AS allowed
            FROM scope_identity
          ), source_scope AS MATERIALIZED (
            SELECT bound_actor,bound_trip,
              public.trip_import_scope_lock(bound_actor::uuid,bound_trip::uuid) AS held
            FROM checked WHERE allowed IS TRUE
          )
          SELECT checked.principal,checked.role,checked.instant,checked.allowed,
            CASE WHEN source_scope.bound_actor IS NOT NULL
              THEN public.trip_core_lock_actor_scope(source_scope.bound_actor::uuid,source_scope.bound_trip::uuid)
            END AS actor
          FROM checked LEFT JOIN source_scope USING (bound_actor,bound_trip)`,
          [scope.actorAccountId, scope.tripId, scope.operationId,
            (gateMode?.sustainedDev && scope.manualCompatibility) || null],
          "scope_before",
        )
      ).rows[0];
      requireCorePgPrincipal(identity);
      if (identity?.allowed !== true) throw new Error("CORE_CAPABILITY_CLOSED");
      // The materialized Source/C lock runs before the owning membership lock.
      const actor = assertBoundCorePgActor(
        identity.actor as CoreActor | undefined, scope.actorAccountId, scope.tripId,
      );
      await lease.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "otr-core2-operation:" + scope.actorAccountId + ":" + scope.operationId,
      ], "operation_lock");
      let locked: CoreGraph | undefined,
        collision = false,
        verified: { command: CoreCommand; intentSha256: string } | undefined;
      const tx: CoreCommandTransaction = {
        actor,
        ...(scope.managedMcp ? {
          async admitManagedWrite(admit, command) {
            await assertCorePgPrincipal(lease);
            return admit(actor.accountId, command, undefined, { query: lease.query });
          },
        } : {}),
        async authoritativeClock() {
          // PostgreSQL keeps this instant fixed for the lifetime of the transaction.
          const clock = identity.instant;
          if (typeof clock !== "string") throw new Error("CORE_CLOCK_UNAVAILABLE");
          return clock.replace(/\+00:00$/, "Z");
        },
        async readReceipt() {
          const row = (
            await lease.query(
              "SELECT id,body FROM public.trip_core_command_receipts WHERE actor_account_id=$1::uuid AND operation_id=$2::uuid",
              [scope.actorAccountId, scope.operationId],
              "receipt_lookup",
            )
          ).rows[0];
          return row
            ? {
                domainReceiptId: row.id as string,
                receiptText: json(row.body),
              }
            : null;
        },
        async hasLegacyOperation() {
          return (
            (
              await lease.query(
                "SELECT 1 FROM public.trip_event_operation_receipts WHERE actor_account_id=$1::uuid AND operation_key=$2::uuid LIMIT 1",
                [scope.actorAccountId, scope.operationId],
                "legacy_receipt_lookup",
              )
            ).rows.length > 0
          );
        },
        async enabledCommands() {
          if (
            gateMode?.sustainedDev &&
            gateMode.reviewedP1 &&
            scope.manualCompatibility !== "MANUAL"
          ) {
            const reviewed = await readReviewedP1Gate(
              lease,
              actor.accountId,
              actor.tripId,
            );
            if (
              ["P1", "P2", "P3", "P4", "P5", "P6"].some((family) =>
                isReviewedP1Gate(
                  reviewed,
                  family as "P1" | "P2" | "P3" | "P4" | "P5" | "P6",
                ),
              )
            )
              return reviewed.enabled_commands as CoreCommandName[];
          }
          const r = await readCoreGate(
            lease,
            actor.accountId,
            actor.tripId,
            gateMode,
            gateMode?.flightJourney
              ? "runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes"
              : "runtime_enabled,enabled_commands",
          );
          if (!r?.runtime_enabled) return [];
          const commands = r.enabled_commands as CoreCommandName[];
          return canWriteFlightJourney(gateMode, actor.accountId, actor.tripId) &&
            !scope.managedMcp &&
            normalManualCapabilities(r, gateMode?.betaLifecycle, gateMode?.candidateNativeManual)?.families.includes("P2")
            ? [...commands, "SET_FLIGHT_JOURNEY"]
            : commands;
        },
        async readLockedGraph(command) {
          await lease.query("SET LOCAL ROLE otr_trip_core_v2_writer", [], "writer_role");
          for (const v of command.baseVector) {
            if (v.kind === "SOURCE" || v.kind === "EXPENSE_LINK") continue;
            const table = coreKindTables[v.kind];
            await lease.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
              "otr-core2-identity:" + v.id,
            ], "target_lock");
            const row = (
              await lease.query(
                `SELECT trip_id${["ITEM", "BOOKING"].includes(v.kind) ? ",business_contract_version" : ""} FROM public.${quoted(table)} WHERE id=$1::uuid FOR UPDATE`,
                [v.id],
                "target_lookup",
              )
            ).rows[0];
            if (
              row &&
              (row.trip_id !== actor.tripId ||
                (v.revision === null &&
                  ["ITEM", "BOOKING"].includes(v.kind) &&
                  row.business_contract_version !== 2))
            )
              collision = true;
          }
          await lease.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
            "otr-core2-trip:" + actor.tripId,
          ], "trip_lock");
          locked = await readCorePgGraph(
            lease,
            actor.tripId,
            command.command === "SET_FLIGHT_JOURNEY" || command.command === "DELETE_ITEM",
          );
          await lease.query("SET LOCAL ROLE otr_trip_core_v2_gateway", [], "gateway_role");
          if (gateMode?.betaLifecycle)
            locked.expense_links = (
              await readCoreExpenseRelations(lease, actor.accountId, actor.tripId)
            ).links;
          return locked;
        },
        async verifyAdmission(command, intent, graph) {
          if (scope.managedMcp && isManualItemDocumentUnlink(command))
            throw new Error("MCP_WRITE_ADMISSION_CLOSED");
          const sourceP1 =
            gateMode?.sustainedDev &&
            gateMode.reviewedP1 &&
            command.admission.mode === "REVIEWED_SOURCE";
          const activation = sourceP1
            ? await readReviewedP1Gate(lease, actor.accountId, actor.tripId)
            : await readCoreGate(
                lease,
                actor.accountId,
                actor.tripId,
                gateMode,
                gateMode?.flightJourney
                  ? "runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes"
                  : undefined,
              );
          const manual = normalManualCapabilities(
            activation, gateMode?.betaLifecycle, gateMode?.candidateNativeManual,
          );
          if (gateMode?.candidateNativeManual && !manual) throw new Error("CORE_CAPABILITY_CLOSED");
          if (gateMode?.sustainedDev && gateMode.betaLifecycle &&
              (command.command === "APPEND_INSTRUCTION" || command.command === "CORRECT_INSTRUCTION")) {
            if (scope.managedMcp ||
                command.admission.mode !== "MANUAL" || command.target.kind !== "INSTRUCTION" ||
                !(manual?.commands as readonly string[] | undefined)?.includes(command.command))
              throw new Error("CORE_CAPABILITY_CLOSED");
            const parentScope = resolveCoreInstructionParentForSubmit(
              graph, actor, command, new Date().toISOString(),
            );
            const parent = graph.itinerary_events.find((item) => item.id === parentScope.parentItemId);
            if (!parent || parent.owner_account_id !== actor.accountId ||
                parentScope.family !== "P3" || !["ARRIVAL", "DEPARTURE"].includes(parentScope.section))
              throw new CoreInstructionScopeError();
            const section = parentScope.section;
            const correction = command.command === "CORRECT_INSTRUCTION";
            const payload = command.payload as {
              acl: { visibility: string; people: string[] };
              sensitivity: string;
              newEntryId?: string;
              sourceRepresentationId?: string | null;
            };
            const existing = graph.trip_instruction_entries.filter(
              (entry) => entry.event_id === parent.id && entry.section === section && entry.hidden_at === null,
            );
            const old = correction ? existing.find((entry) => entry.id === command.target.id) : undefined;
            if (correction) {
              if (!old || old.sensitivity !== payload.sensitivity)
                throw new CoreInstructionScopeError();
              let prior: CoreRow | undefined = old;
              while (prior) {
                const body = (prior.field_state as Record<string, { origin?: string; protected?: boolean }>)[
                  "trip_instruction_entries.body"
                ];
                if (prior.owner_account_id !== actor.accountId || prior.source_representation_id !== null ||
                    body?.origin !== "MANUAL" || body.protected !== true)
                  throw new CoreInstructionScopeError();
                const previousId: unknown = prior.supersedes_id;
                prior = existing.find((entry) => entry.id === previousId);
              }
            } else if (existing.length > 0 || payload.sourceRepresentationId !== null || payload.sensitivity !== "NORMAL") {
              throw new CoreInstructionScopeError();
            }
            const people = old
              ? graph.trip_instruction_visibility_people.filter((edge) => edge.instruction_id === old.id)
              : graph.trip_item_visibility_people.filter((edge) => edge.item_id === parent.id);
            if (payload.acl.visibility !== (old ?? parent).visibility ||
                JSON.stringify([...payload.acl.people].sort()) !== JSON.stringify(people.map((edge) => edge.person_id).sort()))
              throw new CoreInstructionScopeError();
            const result = await lease.query(
              `WITH command_context AS MATERIALIZED (
                 SELECT set_config('otr.core.command',$1,true),set_config('otr.core.family','P3',true),
                   set_config('otr.core.admission','MANUAL',true),set_config('otr.core.target_item',$2,true) AS item,
                   set_config('otr.core.operation',$3,true),set_config('otr.core.instruction_entry',$4,true),
                   set_config('otr.core.instruction_predecessor',$5,true),
                   set_config('otr.core.instruction_section',$8,true)
               )
               SELECT public.trip_core_lock_item_manage($6::uuid,$7::uuid,item::uuid) AS can_manage
               FROM command_context`,
              [command.command, parentScope.parentItemId, command.operationId,
               payload.newEntryId ?? command.target.id, old?.id ?? "", actor.accountId, actor.tripId, section],
              "command_scope",
            );
            if (result.rows[0]?.can_manage !== true)
              throw new CoreInstructionScopeError();
            if (collision) throw new Error("REVISION_CONFLICT");
            return;
          }

          if (isManualDocumentTitleEdit(command)) {
            if (scope.managedMcp || !gateMode?.sustainedDev || activation?.runtime_enabled !== true ||
                !manual?.commands.includes("SET_ITEM_TEXT") ||
                !manual.commands.includes("CREATE_DOCUMENT_METADATA"))
              throw Error("CORE_CAPABILITY_CLOSED");
            const document = graph.trip_operational_documents.find((row) => row.id === command.target.id);
            if (!document || document.trip_id !== actor.tripId ||
                document.owner_account_id !== actor.accountId || document.hidden_at !== null)
              throw Error("NOT_VISIBLE");
            await lease.query(
              "SELECT set_config('otr.core.command','SET_ITEM_TEXT',true),set_config('otr.core.admission','MANUAL',true),set_config('otr.core.document_title_target',$1,true)",
              [command.target.id],
            );
            if (collision) throw Error("REVISION_CONFLICT");
            return;
          }

          if (command.command === "SET_FLIGHT_JOURNEY") {
            if (
              !canWriteFlightJourney(gateMode, actor.accountId, actor.tripId) ||
              scope.managedMcp ||
              !manual?.families.includes("P2")
            )
              throw new Error("CORE_CAPABILITY_CLOSED");
            if (collision) throw new Error("REVISION_CONFLICT");
            await lease.query(
              "SELECT set_config('otr.core.command','SET_FLIGHT_JOURNEY',true),set_config('otr.core.family','P2',true),set_config('otr.core.admission','MANUAL',true),set_config('otr.core.flight_journey_id',$1,true)",
              [command.target.id],
            );
            return;
          }
          const normal = manual !== null;
          const ordinaryFlightPatch =
            normal &&
            gateMode?.sustainedDev === true &&
            gateMode.betaLifecycle === true &&
            !scope.managedMcp &&
            scope.manualCompatibility === "MANUAL" &&
            command.command === "SET_AUTHORED_FLIGHT_DETAILS" &&
            command.admission.mode === "MANUAL" &&
            Object.hasOwn(command.payload as object, "patch");
          const localMetadata = command.command === "CREATE_DOCUMENT_METADATA";
          const documentLink = command.command === "RECONCILE_ITEM_DOCUMENTS";
          const expenseLink =
            gateMode?.betaLifecycle === true &&
            ["LINK_EXPENSE", "UNLINK_EXPENSE"].includes(command.command) &&
            Object.hasOwn(command.payload as object, "expectedExpenseRevision");
          const itemId = expenseLink
            ? (command.payload as { targetId: string }).targetId
            : command.target.id;
          const finiteFamily =
            command.command === "CREATE_SPARSE_FLIGHT"
              ? "P2"
              : command.command === "CREATE_ITEM"
                ? (command.payload as { family?: string }).family
                : graph.itinerary_events.find((item) => item.id === itemId)
                    ?.experience_family;
          const reviewed =
            sourceP1 &&
            isReviewedP1Gate(
              activation,
              finiteFamily === "P2"
                ? "P2"
                : finiteFamily === "P3"
                  ? "P3"
                  : finiteFamily === "P4"
                    ? "P4"
                    : finiteFamily === "P6"
                      ? "P6"
                      : finiteFamily === "P5"
                        ? "P5"
                        : "P1",
            );
          if (
            reviewed
              ? command.command !==
                  (finiteFamily === "P2" ? "CREATE_SPARSE_FLIGHT" : "CREATE_ITEM") ||
                !["P1", "P2", "P3", "P4", "P5", "P6"].includes(String(finiteFamily)) ||
                !command.admission.sourceIntentId ||
                command.admission.policyVersion !== null
              : normal
                ? (command.admission.mode !== "MANUAL" &&
                    !(manual!.importEnabled && isNormalImportCoreCommand(command))) ||
                  (!localMetadata &&
                    !documentLink &&
                    !manual!.families.includes(String(finiteFamily))) ||
                  !(manual!.commands as readonly string[]).includes(command.command) ||
                  (command.command === "CREATE_ITEM" && finiteFamily === "P2") ||
                  (command.command === "SET_AUTHORED_FLIGHT_DETAILS" &&
                    finiteFamily !== "P2") ||
                  (command.admission.mode === "MANUAL" &&
                    !localMetadata &&
                    !documentLink &&
                    !isNormalManualCoreCommand(command, String(finiteFamily))) ||
                  (finiteFamily === "P2" &&
                    command.command === "SET_ITEM_TEXT" &&
                    !(manual!.commands as readonly string[]).includes("DELETE_ITEM")) ||
                  (command.command === "SET_STAY_DETAILS" && finiteFamily !== "P3") ||
                  (command.command === "SET_RENTAL_DETAILS" && finiteFamily !== "P4") ||
                  (command.command === "SET_TRANSPORT_DETAILS" &&
                    finiteFamily !== "P5") ||
                  (command.command === "SET_ACTIVITY_DETAILS" && finiteFamily !== "P6")
                : command.command !== "CREATE_ITEM" ||
                  command.admission.mode !== "MANUAL" ||
                  (finiteFamily !== "P1" && finiteFamily !== "P3")
          )
            throw new Error("CORE_CAPABILITY_CLOSED");
          if (
            normal &&
            !gateMode?.betaLifecycle &&
            !localMetadata &&
            command.command !== "CREATE_ITEM" &&
            command.command !== "CREATE_SPARSE_FLIGHT" &&
            graph.itinerary_events.find((item) => item.id === itemId)
              ?.owner_account_id !== actor.accountId
          )
            throw new Error("CORE_CREATOR_REQUIRED");
          if (
            normal &&
            !gateMode?.betaLifecycle &&
            !documentLink &&
            finiteFamily === "P2" &&
            command.command === "SET_AUTHORED_FLIGHT_DETAILS"
          ) {
            if (
              graph.trip_flight_intents.find(
                (intent) => intent.event_id === command.target.id,
              )?.qualification !== "SPARSE" ||
              graph.itinerary_transport_services.some(
                (service) => service.event_id === command.target.id,
              ) ||
              graph.trip_booking_item_links.some(
                (link) => link.item_id === command.target.id && link.active,
              )
            )
              throw new Error("MANUAL_FLIGHT_EDIT_UNAVAILABLE");
            const retained = (
              await lease.query(
                "SELECT operation_id,canonical_intent_text,intent_sha256,receipt_sha256,body,outcome FROM public.trip_core_command_receipts WHERE actor_account_id=$1::uuid AND trip_id=$2::uuid AND body->>'command'='CREATE_SPARSE_FLIGHT' AND outcome='APPLIED'",
                [actor.accountId, actor.tripId],
              )
            ).rows;
            let manualCreate = false;
            for (const row of retained) {
              const created = validateCoreCommand(
                JSON.parse(String(row.canonical_intent_text)),
              );
              if (
                created.command !== "CREATE_SPARSE_FLIGHT" ||
                created.admission.mode !==
                  (command.admission.mode === "IMPORT" ? "IMPORT" : "MANUAL") ||
                created.target.id !== command.target.id ||
                created.tripId !== actor.tripId
              )
                continue;
              const receipt = await validateCoreReceipt(
                typeof row.body === "string" ? JSON.parse(row.body) : row.body,
                hash,
              );
              if (
                created.operationId === row.operation_id &&
                (await coreHashValue("otr-trip-core-intent-v2", created, hash)) ===
                  row.intent_sha256 &&
                receipt.actorAccountId === actor.accountId &&
                receipt.tripId === actor.tripId &&
                receipt.operationId === created.operationId &&
                receipt.command === created.command &&
                receipt.intentSha256 === row.intent_sha256 &&
                receipt.receiptSha256 === row.receipt_sha256 &&
                receipt.outcome === "APPLIED" &&
                receipt.result.created.some(
                  (target) => target.kind === "ITEM" && target.id === command.target.id,
                )
              ) {
                manualCreate = true;
                break;
              }
            }
            if (!manualCreate) throw new Error("MANUAL_FLIGHT_CREATE_RECEIPT_REQUIRED");
          }
          const commandContext = `SELECT set_config('otr.core.command',$1,true),
            set_config('otr.core.family',$2,true),set_config('otr.core.admission',$3,true),
            set_config('otr.core.target_item',$4,true) AS item,
            set_config('otr.core.operation',$5,true),set_config('otr.core.source_intent',$6,true),
            set_config('otr.core.p2_field_patch',$7,true)`;
          const lockItem = normal && gateMode?.betaLifecycle && !localMetadata && !documentLink;
          // The owning function verifies the scoped GUCs and locks the row itself.
          const eligibility = await lease.query(
            lockItem
              ? `WITH command_context AS MATERIALIZED (${commandContext})
                 SELECT public.trip_core_lock_item_manage($8::uuid,$9::uuid,item::uuid) AS trip_core_lock_item_manage
                 FROM command_context`
              : commandContext,
            [
              command.command,
              finiteFamily,
              command.admission.mode,
              itemId,
              command.operationId,
              command.admission.sourceIntentId ?? "",
              ordinaryFlightPatch ? "1" : "",
              ...(lockItem ? [actor.accountId, actor.tripId] : []),
            ],
            "command_scope",
          );
          if (
            lockItem &&
            command.command === "SET_AUTHORED_FLIGHT_DETAILS" &&
            eligibility.rows[0]?.trip_core_lock_item_manage !== true
          )
            throw new Error(ordinaryFlightPatch
              ? "MANUAL_FLIGHT_EDIT_UNAVAILABLE"
              : "MANUAL_FLIGHT_CREATE_RECEIPT_REQUIRED");
          if (collision) throw new Error("REVISION_CONFLICT");
          if (command.command === "SET_ORDINARY_ORDER") {
            const bindings = (
              await lease.query(
                "SELECT public.trip_core_read_person_bindings($1::uuid,$2::uuid) AS bindings",
                [actor.accountId, actor.tripId],
              )
            ).rows[0]?.bindings as {
              person_id: string;
              account_id: string | null;
              active: boolean;
              participating: boolean;
            }[];
            if (
              !bindings?.some(
                (b) =>
                  b.person_id === actor.personId &&
                  b.account_id === actor.accountId &&
                  b.active &&
                  b.participating,
              )
            )
              throw new Error("INVALID_SELF_PERSON");
          }

          const gate = sourceP1
            ? activation
            : await readCoreGate(
                lease,
                actor.accountId,
                actor.tripId,
                gateMode,
                "enabled_families,enabled_admission_modes",
              );
          const family =
            command.command === "CREATE_SPARSE_FLIGHT"
              ? "P2"
              : ((command.payload as { family?: string }).family ??
                (command.target.kind === "ITEM"
                  ? graph.itinerary_events.find((r) => r.id === command.target.id)
                      ?.experience_family
                  : undefined));
          if (
            !gate ||
            !(gate.enabled_admission_modes as string[]).includes(
              command.admission.mode,
            ) ||
            (family &&
              !documentLink &&
              !(gate.enabled_families as string[]).includes(family as string))
          )
            throw new Error("CORE_CAPABILITY_CLOSED");
          const requiresTemporalAuthority = (value: unknown): boolean => {
            if (!value || typeof value !== "object") return false;
            return Object.entries(value).some(
              ([key, child]) =>
                ([
                  "source_instant",
                  "sourceInstant",
                  "interpretation_key",
                  "interpretationKey",
                ].includes(key) &&
                  child !== null) ||
                requiresTemporalAuthority(child),
            );
          };
          if (
            requiresTemporalAuthority(command.payload) ||
            !["MANUAL", "IMPORT"].includes(command.admission.mode) ||
            command.baseVector.some((v) => v.kind === "SOURCE") ||
            ["CREATE_DOCUMENT", "AUTHORIZE_DOCUMENT_COPY"].includes(command.command) ||
            (!expenseLink &&
              ["LINK_EXPENSE", "UNLINK_EXPENSE"].includes(command.command)) ||
            (command.command === "APPEND_INSTRUCTION" &&
              (command.payload as { sourceRepresentationId: string | null })
                .sourceRepresentationId !== null)
          ) {
            if (scope.managedMcp) throw new Error("MCP_WRITE_ADMISSION_CLOSED");
            if (!admission) throw new Error("OWNING_CAPABILITY_REQUIRED");
            const owning = await admission.verify(lease, actor, command, intent, graph);
            verified = { command, intentSha256: intent };
            return owning;
          }
        },
        async verifyExpenseLink(command) {
          if (!gateMode?.betaLifecycle) return undefined;
          return verifyCoreExpenseLink(lease, actor.accountId, command);
        },
        async admissionAudit() {
          return verified && admission?.audit
            ? admission.audit(lease, actor, verified.command, verified.intentSha256)
            : { evidenceRefs: [], authorizationRefs: [] };
        },
        async lifecycleContext() {
          if (!gateMode?.betaLifecycle) return undefined;
          const gate = await readCoreGate(
            lease,
            actor.accountId,
            actor.tripId,
            gateMode,
            "runtime_enabled,enabled_commands",
          );
          if (!(gate?.enabled_commands as string[] | undefined)?.includes("DELETE_ITEM"))
            return undefined;
          return readCoreLifecycleState(lease, actor.accountId, actor.tripId);
        },
        async lifecycleGraphHash(command, graph) {
          return "graphHash" in (command.payload as object)
            ? coreLifecycleGraphHash(graph, actor, command, hash)
            : undefined;
        },
        async canReadReceipt(receipt) {
          if (!actor.active) return false;
          if (
            receipt.command === "SET_FLIGHT_JOURNEY" &&
            !gateMode?.flightJourneyRead &&
            !canWriteFlightJourney(gateMode, actor.accountId, actor.tripId)
          )
            return false;
          const privateProof = (value: unknown): boolean => {
            if (!value || typeof value !== "object") return false;
            return Object.entries(value).some(([key, child]) => {
              if (
                key === "spatial_provenance_refs" &&
                coreAuthoredAppleSelectionSchema.safeParse(child).success
              )
                return false;
              return (
                (["evidence_ref", "source_representation_id"].includes(key) && child !== null) ||
                (!key.includes(".") &&
                  key.endsWith("provenance_refs") &&
                  child !== null &&
                  typeof child === "object" &&
                  Object.keys(child).length > 0) ||
                privateProof(child)
              );
            });
          };
          if (
            (receipt.audit.evidenceRefs.length || privateProof(receipt.audit)) &&
            (!admission?.canReadAudit ||
              !(await admission.canReadAudit(lease, actor, receipt)))
          )
            return false;
          let graph = locked;
          if (!graph) {
            await lease.query("SET LOCAL ROLE otr_trip_core_v2_writer", [], "writer_role");
            graph = await readCorePgGraph(
              lease,
              actor.tripId,
              receipt.command === "SET_FLIGHT_JOURNEY",
            );
            await lease.query("SET LOCAL ROLE otr_trip_core_v2_gateway", [], "gateway_role");
          }
          for (const v of receipt.targetVector) {
            if (v.kind === "SOURCE") return false;
            if (v.kind === "EXPENSE_LINK") {
              if (!gateMode?.betaLifecycle) return false;
              const row = (
                await lease.query(
                  "SELECT canonical_intent_text FROM public.trip_core_command_receipts WHERE actor_account_id=$1::uuid AND trip_id=$2::uuid AND operation_id=$3::uuid",
                  [actor.accountId, actor.tripId, receipt.operationId],
                )
              ).rows[0];
              if (typeof row?.canonical_intent_text !== "string") return false;
              const command = validateCoreCommand(JSON.parse(row.canonical_intent_text)),
                p = command.payload as {
                  expenseId?: string;
                  targetKind?: string;
                  targetId?: string;
                };
              if (
                command.operationId !== receipt.operationId ||
                command.tripId !== actor.tripId ||
                command.target.kind !== "EXPENSE_LINK" ||
                command.target.id !== v.id ||
                p.targetKind !== "ITEM" ||
                !p.expenseId ||
                !p.targetId ||
                (await coreHashValue("otr-trip-core-intent-v2", command, hash)) !==
                  receipt.intentSha256
              )
                return false;
              const rights = await readCoreExpenseRelations(
                  lease,
                  actor.accountId,
                  actor.tripId,
                ),
                item = graph.itinerary_events.find((item) => item.id === p.targetId);
              if (
                !rights.authorizedExpenseIds.includes(p.expenseId) ||
                !item ||
                !coreCanRead(graph, actor, "ITEM", item)
              )
                return false;
              continue;
            }
            const row = graph[coreKindTables[v.kind as CoreKind]].find(
              (r) => r.id === v.id,
            );
            if (
              row &&
              v.kind === "ORDER" &&
              (row.nodes as { eventId: string }[]).some((n) => {
                const item = graph!.itinerary_events.find((x) => x.id === n.eventId);
                return !item || !coreCanRead(graph!, actor, "ITEM", item);
              })
            )
              return false;
            if (!row) {
              if (
                v.baseRevision === null &&
                ["REJECTED", "CONFLICT"].includes(receipt.outcome)
              )
                continue;
              return false;
            }
            if (!coreCanRead(graph, actor, v.kind as CoreKind, row)) return false;
            if (
              v.kind === "DOCUMENT" &&
              row.custody !== "LOCAL_ONLY" &&
              (!admission || !(await admission.canReadOriginal(lease, actor, row)))
            )
              return false;
          }
          if (
            receipt.command.includes("FLIGHT") &&
            receipt.command !== "CREATE_SPARSE_FLIGHT" &&
            receipt.command !== "SET_AUTHORED_FLIGHT_DETAILS" &&
            receipt.command !== "SET_FLIGHT_JOURNEY" &&
            (!admission ||
              !(await admission.canReadSourceReceipt(lease, actor, receipt.operationId)))
          )
            return false;
          return true;
        },
        async commit(mutation, receipt, canonicalIntent) {
          await validateCoreReceipt(receipt, hash);
          await lease.query("SET LOCAL ROLE otr_trip_core_v2_writer", [], "writer_role");
          await lease.query("SELECT set_config('otr.core.actor',$1,true)", [
            actor.accountId,
          ], "actor_bind");
          if (mutation) await persist(lease, locked!, mutation);
          const id = randomUUID();
          await lease.query(
            "INSERT INTO public.trip_core_command_receipts(id,trip_id,actor_account_id,operation_id,intent_version,command_version,receipt_version,intent_sha256,canonical_intent_text,receipt_sha256,body,outcome,committed_at) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,2,2,2,$5,$6,$7,$8::jsonb,$9,$10::timestamptz)",
            [
              id,
              actor.tripId,
              actor.accountId,
              scope.operationId,
              receipt.intentSha256,
              canonicalIntent,
              receipt.receiptSha256,
              json(receipt),
              receipt.outcome,
              receipt.committedAt,
            ],
            "receipt_insert",
          );
          if (mutation)
            await lease.query(
              "INSERT INTO public.trip_core_read_state(trip_id) VALUES($1::uuid) ON CONFLICT(trip_id) DO UPDATE SET revision=trip_core_read_state.revision+1",
              [actor.tripId],
              "read_revision",
            );
          await lease.query("SET LOCAL ROLE otr_trip_core_v2_gateway", [], "gateway_role");
          if (mutation) locked = mutation.graph;
          return id;
        },
      };
      const result = await work(tx);
      const finalScope = await lease.query(
        "SELECT public.trip_core_finite_scope_allowed($1::uuid,$2::uuid) AS allowed",
        [scope.actorAccountId, scope.tripId],
        "scope_after",
      );
      if (finalScope.rows[0]?.allowed !== true) throw new Error("CORE_CAPABILITY_CLOSED");
      return result;
    },
  };
}

export async function readCorePgOperation(
  storage: CoreCommandStorage,
  actorAccountId: string,
  tripId: string,
  operationId: string,
  hash: ImportHash,
) {
  for (const id of [actorAccountId, tripId, operationId]) coreUuid.parse(id);
  return storage.withLockedCommand(
    { actorAccountId, tripId, operationId, baseVector: [], manualCompatibility: "READ" },
    async (tx) => {
      const prior = await tx.readReceipt();
      if (!prior) return null;
      const receipt = await validateCoreReceipt(JSON.parse(prior.receiptText), hash);
      if (
        receipt.actorAccountId !== actorAccountId ||
        receipt.tripId !== tripId ||
        receipt.operationId !== operationId
      )
        return null;
      return (await tx.canReadReceipt(receipt))
        ? {
            projection: "FULL" as const,
            domainReceiptId: prior.domainReceiptId,
            receipt,
          }
        : coreReceiptStatus(prior.domainReceiptId, receipt);
    },
  );
}
