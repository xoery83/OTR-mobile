import { measureSourcePdfPhase } from "./sourcePdfTiming";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";
import {
  tripMetadataRevisionedReceiptSchema,
  tripMetadataRevisionedUpdateSchema,
  type TripMetadataRevisionedUpdate,
  tripMetadataRevisionedSnapshotSchema,
} from "../../src/domain/trip/tripMetadataV2Contract";
import type { TripMetadataV2Port } from "./tripMetadataV2";
import { TripMetadataError } from "./tripMetadata";
import { classifyTripMetadataPgFailure } from "./tripMetadataPgStorage";
import type { ManagedConsentQuery, ManagedWriteAdmission } from "./managedWriteAdmission";
import { canonicalCoreJson } from "../../src/domain/trip/tripCoreV2Json";
type MetadataQuery = (
  sql: string,
  parameters: readonly unknown[],
  actor: string,
  trip: string | null,
  operation: string,
  kind: "update" | "receipt" | "snapshot",
  admission?: { check: ManagedWriteAdmission; input: TripMetadataRevisionedUpdate },
) => Promise<
  | ReturnType<typeof tripMetadataRevisionedReceiptSchema.parse>
  | ReturnType<typeof tripMetadataRevisionedSnapshotSchema.parse>
  | null
>;
type ManagedMetadataOptions = Readonly<{
  managedAdmissionUsesWriterTransaction: true;
  readWithTripMembership?: boolean;
  selectIssuer?: (lease: ManagedConsentQuery) => Promise<void>;
}>;

async function queryMetadataOnLease(
  lease: CorePgLease,
  options: ManagedMetadataOptions | undefined,
  ...[sql, parameters, actor, trip, operation, kind, admission]: Parameters<MetadataQuery>
): ReturnType<MetadataQuery> {
  const memberRead = kind === "snapshot" && options?.readWithTripMembership;
  const scope = async () => {
    if (memberRead) return;
    const result = await lease.query(
      "SELECT public.trip_metadata_finite_scope_allowed($1::uuid,$2::uuid,$3::uuid) AS allowed",
      [actor, trip, operation],
    );
    if (result.rows[0]?.allowed !== true)
      throw new TripMetadataError(503, "TRIP_METADATA_CLOSED");
  };
  if (options && kind === "update" && !admission)
    throw new TripMetadataError(401, "MCP_WRITE_ADMISSION_DENIED");
  await scope();
  if (admission && kind === "update") {
    const input = admission.input;
    const reads = metadataStorage((...args) => queryMetadataOnLease(lease, undefined, ...args));
    // The snapshot holds shared row locks. Release them before the RPC acquires write locks.
    await lease.query("SAVEPOINT mcp_metadata_preflight");
    const snapshot = await reads.snapshot(actor, input.tripId, operation);
    if (
      (snapshot.metadataRevision !== input.expectedMetadataRevision ||
        snapshot.formatVersion !== input.formatVersion ||
        canonicalCoreJson(snapshot.metadata) !== canonicalCoreJson(input.before)) &&
      !(await reads.receipt(actor, operation))
    )
      throw new TripMetadataError(409, "TRIP_METADATA_CONFLICT");
    await lease.query("ROLLBACK TO SAVEPOINT mcp_metadata_preflight");
    await lease.query("RELEASE SAVEPOINT mcp_metadata_preflight");
    // The external OAuth and Consent recheck can outlast the normal 5-second PG idle limit.
    await lease.query("SET LOCAL idle_in_transaction_session_timeout='20s'");
    await measureSourcePdfPhase("metadata_admission", async () => {
      if (options?.selectIssuer) await options.selectIssuer(lease);
      const allowed = options?.managedAdmissionUsesWriterTransaction
        ? await admission.check(actor, input, undefined, lease)
        : await admission.check(actor, input);
      if (!allowed)
        throw new TripMetadataError(401, "MCP_WRITE_ADMISSION_DENIED");
    });
    await lease.query("SET LOCAL idle_in_transaction_session_timeout TO DEFAULT");
  }
  const result = (await lease.query(sql, memberRead ? [actor, trip, null] : parameters)).rows[0]?.result;
  const checked =
    result === null && kind === "receipt"
      ? null
      : kind === "snapshot"
        ? tripMetadataRevisionedSnapshotSchema.parse(result)
        : tripMetadataRevisionedReceiptSchema.parse(result);
  if (
    checked !== null &&
    (checked.actorAccountId !== actor ||
      (trip !== null && checked.tripId !== trip) ||
      ("operationId" in checked && checked.operationId !== operation))
  )
    throw new TripMetadataError(503, "TRIP_METADATA_RESULT_MISMATCH");
  await scope();
  return checked;
}
function metadataStorage(query: MetadataQuery): TripMetadataV2Port {
  return {
    async update(actor, input, admit) {
      return tripMetadataRevisionedReceiptSchema.parse(
        await query(
          "SELECT public.trip_metadata_update_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result",
          [input.operationId, actor, input.tripId, JSON.stringify(input)],
          actor,
          input.tripId,
          input.operationId,
          "update",
          admit ? { check: admit, input } : undefined,
        ),
      );
    },
    async receipt(actor, operation) {
      const result = await query(
        "SELECT public.trip_metadata_update_result($1::uuid,$2::uuid) AS result",
        [operation, actor],
        actor,
        null,
        operation,
        "receipt",
      );
      return result === null ? null : tripMetadataRevisionedReceiptSchema.parse(result);
    },
    async snapshot(actor, trip, operation) {
      return tripMetadataRevisionedSnapshotSchema.parse(
        await query(
          "SELECT public.trip_metadata_snapshot($1::uuid,$2::uuid,$3::uuid) AS result",
          [actor, trip, operation],
          actor,
          trip,
          operation,
          "snapshot",
        ),
      );
    },
  };
}
export function createTripMetadataV2PgStorage(
  connection: CorePgConnection & {
    withReadLease?: CorePgConnection["withLease"];
    withManagedUpdateLease?: CorePgConnection["withLease"];
  },
  options?: ManagedMetadataOptions,
): TripMetadataV2Port {
  const query: MetadataQuery = async (...args) => {
    let entered = false;
    try {
      const work = async (lease: CorePgLease) => {
        entered = true;
        await measureSourcePdfPhase("metadata_begin", () => lease.query("BEGIN"));
        try {
          const result = await queryMetadataOnLease(lease, options, ...args);
          await measureSourcePdfPhase("metadata_commit", () => lease.query("COMMIT"));
          return result;
        } catch (e) {
          await lease.query("ROLLBACK").catch(() => lease.retire());
          throw e;
        }
      };
      // Managed writes still recheck current authorization and the exact input after acquiring the lease.
      if (args[6] && connection.withManagedUpdateLease)
        return await connection.withManagedUpdateLease(work);
      return args[5] !== "update" && connection.withReadLease
        ? await connection.withReadLease(work)
        : await connection.withLease(work);
    } catch (e) {
      if (args[6] && !entered && e instanceof Error && e.message === "CORE_CONNECTION_BUSY")
        throw new TripMetadataError(503, "TRIP_METADATA_LEASE_BUSY");
      classifyTripMetadataPgFailure(e);
    }
  };
  return metadataStorage(query);
}

// Internal composition only: caller owns the running transaction and authorized principal.
export async function withTripMetadataV2PgStorageOnTransaction<T>(
  lease: CorePgLease,
  work: (storage: TripMetadataV2Port) => Promise<T>,
): Promise<T> {
  let active = true,
    pending = 0;
  const state = { failure: null as { error: unknown } | null };
  let retired = false;
  function invalidate(error: unknown) {
    state.failure ??= { error };
    if (!retired) {
      retired = true;
      try {
        lease.retire();
      } catch {
        /* Owning scope still performs final cleanup. */
      }
    }
  }
  const assertActive = () => {
    if (!active) throw new TripMetadataError(503, "TRIP_METADATA_TRANSACTION_RELEASED");
    if (retired) throw new TripMetadataError(503, "TRIP_METADATA_TRANSACTION_FAILED");
  };
  const scopedLease: CorePgLease = {
    retire: () => {
      assertActive();
      lease.retire();
    },
    async query(sql, parameters) {
      assertActive();
      const result = await lease.query(sql, parameters);
      assertActive();
      return result;
    },
  };
  function run<R>(task: () => Promise<R>): Promise<R> {
    try {
      assertActive();
      if (pending) throw new TripMetadataError(503, "TRIP_METADATA_TRANSACTION_BUSY");
    } catch (error) {
      invalidate(error);
      const rejected = Promise.reject<R>(error);
      void rejected.catch(() => {});
      return rejected;
    }
    pending++;
    const result = (async () => {
      try {
        return await task();
      } catch (error) {
        const bounded =
          error instanceof TripMetadataError
            ? error
            : new TripMetadataError(503, "TRIP_METADATA_UNAVAILABLE");
        invalidate(bounded);
        throw bounded;
      } finally {
        pending--;
      }
    })();
    void result.catch((error: unknown) => {
      invalidate(error);
    });
    return result;
  }
  const query: MetadataQuery = async (...args) => {
    try {
      return await queryMetadataOnLease(scopedLease, undefined, ...args);
    } catch (error) {
      classifyTripMetadataPgFailure(error);
    }
  };
  const port = metadataStorage(query);
  const bounded: TripMetadataV2Port = Object.freeze({
    update: (actor, input, admit) =>
      run(() =>
        port.update(actor, tripMetadataRevisionedUpdateSchema.parse(input), admit),
      ),
    receipt: (...args) => run(() => port.receipt(...args)),
    snapshot: (...args) => run(() => port.snapshot(...args)),
  });
  try {
    const result = await work(bounded);
    if (pending)
      throw new TripMetadataError(503, "TRIP_METADATA_TRANSACTION_WORK_PENDING");
    if (state.failure) throw state.failure.error;
    return result;
  } catch (error) {
    active = false;
    // The caller's transaction is unusable after any partial or unawaited operation.
    invalidate(error);
    const cause = state.failure?.error;
    if (cause instanceof TripMetadataError) throw cause;
    throw new TripMetadataError(503, "TRIP_METADATA_UNAVAILABLE");
  } finally {
    active = false;
  }
}
