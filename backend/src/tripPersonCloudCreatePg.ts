import {
  personCloudCreateCommandSchema,
  personCloudCreateAdditiveSchema,
  personCloudCreateAdditiveReceiptSchema,
  personCloudCreateCommandReceiptSchema,
  type PersonCloudCreateCommand,
} from "../../src/domain/trip/tripPersonCloudCreate";
import {
  PersonCloudCreateError,
  type TripPersonCloudCreatePort,
} from "./tripPersonCloudCreateHttp";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";
import { canonicalCoreJson, type Json } from "../../src/domain/trip/tripCoreV2Json";
import { createTripPersonManagementPgPort } from "./tripPersonManagement";

type PersonQuery = (
  actor: string,
  trip: string,
  operation: string,
  request?: PersonCloudCreateCommand,
) => Promise<ReturnType<typeof personCloudCreateCommandReceiptSchema.parse> | null>;

function classify(error: unknown, existingOwnerV2 = false): never {
  if (error instanceof PersonCloudCreateError) throw error;
  const pg = error as { code?: string; message?: string } | null | undefined;
  const code = pg?.code;
  if (code === "42501") throw new PersonCloudCreateError(403, "PERSON_CREATE_FORBIDDEN");
  if (code === "23505") throw new PersonCloudCreateError(409, "PERSON_CREATE_COLLISION");
  if (existingOwnerV2 && pg?.message === "PERSON_CREATE_STALE" &&
      (code === "40001" || code === "PT409"))
    throw new PersonCloudCreateError(409, "PERSON_CREATE_STALE");
  if (existingOwnerV2 && pg?.message === "PERSON_CREATE_OPERATION_BUSY" &&
      (code === "40001" || code === "PT503"))
    throw new PersonCloudCreateError(503, "PERSON_CREATE_OPERATION_BUSY");
  if (["22023", "22P02"].includes(code ?? ""))
    throw new PersonCloudCreateError(400, "PERSON_CREATE_INVALID");
  throw new PersonCloudCreateError(503, "PERSON_CREATE_UNAVAILABLE");
}
async function queryPersonOnLease(
  lease: CorePgLease,
  ...[actor, trip, operation, request]: Parameters<PersonQuery>
): ReturnType<PersonQuery> {
  const raw = (
    await lease.query(
      request
        ? "SELECT public.trip_person_cloud_create_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result"
        : "SELECT public.trip_person_cloud_create_result($1::uuid,$2::uuid,$3::uuid) AS result",
      request
        ? [actor, trip, operation, JSON.stringify(request)]
        : [actor, trip, operation],
    )
  ).rows[0]?.result;
  const result = raw === null ? null : personCloudCreateCommandReceiptSchema.parse(raw);
  if (
    result &&
    (result.actorAccountId !== actor ||
      result.request.tripId !== trip ||
      result.request.operationId !== operation ||
      (request &&
        canonicalCoreJson(result.request as unknown as Json) !==
          canonicalCoreJson(request as unknown as Json)))
  )
    throw new PersonCloudCreateError(503, "PERSON_RECEIPT_BINDING");
  if (request && !result) throw new PersonCloudCreateError(503, "PERSON_RECEIPT_MISSING");
  return result;
}
function personStorage(
  run: PersonQuery,
  existingOwnerV2 = false,
): TripPersonCloudCreatePort {
  return {
    ...(existingOwnerV2 ? { existingOwnerV2: true as const } : {}),
    async create(actor, request) {
      const parsed = personCloudCreateCommandSchema.parse(request);
      if (parsed.version === 2 && !existingOwnerV2)
        throw new PersonCloudCreateError(503, "PERSON_CREATE_V2_CLOSED");
      return (await run(actor, parsed.tripId, parsed.operationId, parsed))!;
    },
    receipt(actor, trip, operation) {
      return run(actor, trip, operation);
    },
  };
}
const additiveCommand = "public.trip_person_cloud_create_additive";
const additiveResult = "public.trip_person_cloud_create_additive_result";
const additiveCommandSignature = `${additiveCommand}(uuid,uuid,uuid,jsonb)`;

function createAdditivePersonPort(connection: CorePgConnection): NonNullable<TripPersonCloudCreatePort["additive"]> {
  const run = async (actor: string, trip: string, operation: string, input?: unknown) => {
    const request = input === undefined ? undefined : personCloudCreateAdditiveSchema.parse(input);
    try {
      return await connection.withLease(async (lease) => {
        await lease.query("BEGIN");
        try {
          const raw = (await lease.query(
            request
              ? `SELECT ${additiveCommand}($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result`
              : `SELECT ${additiveResult}($1::uuid,$2::uuid,$3::uuid) AS result`,
            request ? [actor, trip, operation, JSON.stringify(request)] : [actor, trip, operation],
          )).rows[0]?.result;
          const result = raw === null ? null : personCloudCreateAdditiveReceiptSchema.parse(raw);
          if ((request && !result) || (result &&
            (result.actorAccountId !== actor || result.request.tripId !== trip ||
              result.request.operationId !== operation || (request &&
              canonicalCoreJson(result.request as Json) !== canonicalCoreJson(request as Json)))))
            throw new PersonCloudCreateError(503, "PERSON_RECEIPT_BINDING");
          await lease.query("COMMIT");
          return result;
        } catch (error) {
          try {
            await lease.query("ROLLBACK");
          } catch {
            lease.retire();
            throw new PersonCloudCreateError(503, "PERSON_CREATE_UNAVAILABLE");
          }
          throw error;
        }
      });
    } catch (error) {
      const failure = error as { code?: string; message?: string };
      const code = failure?.code;
      // The owning function raises this literal for actor or Trip denial.
      // Other create privilege failures are retryable. A later ACL read
      // could observe a different grant during a pause or resume.
      if (request && code === "42501" && failure.message !== "PERSON_CREATE_FORBIDDEN")
        throw new PersonCloudCreateError(503, "PERSON_CREATE_V3_CLOSED");
      if (code === "PCA01") throw new PersonCloudCreateError(409, "PERSON_CREATE_EPOCH_CHANGED");
      if (code === "PCA02") throw new PersonCloudCreateError(409, "PERSON_CREATE_OPERATION_REUSED");
      if (code === "PCA03") throw new PersonCloudCreateError(409, "PERSON_CREATE_IDENTITY_EXISTS");
      if (code === "55P03") throw new PersonCloudCreateError(503, "PERSON_CREATE_BUSY");
      if (code === "42883") throw new PersonCloudCreateError(503, "PERSON_CREATE_V3_CLOSED");
      classify(error);
    }
  };
  return {
    async available() {
      try {
        return await connection.withLease(async (lease) => {
          try {
            await lease.query("BEGIN READ ONLY");
            const result = await lease.query(
              `SELECT has_function_privilege(to_regprocedure($1), 'EXECUTE') IS TRUE
                   AND has_function_privilege(to_regprocedure($2), 'EXECUTE') IS TRUE AS available`,
              [additiveCommandSignature, `${additiveResult}(uuid,uuid,uuid)`],
            );
            await lease.query("COMMIT");
            return result.rows[0]?.available === true;
          } catch (error) {
            await lease.query("ROLLBACK").catch(() => lease.retire());
            throw error;
          }
        });
      } catch {
        return false;
      }
    },
    async create(actor, request) {
      return (await run(actor, request.tripId, request.operationId, request))!;
    },
    receipt: run,
  };
}

export function createTripPersonCloudCreatePgPort(
  connection: CorePgConnection,
  options: { existingOwnerV2?: true } = {},
): TripPersonCloudCreatePort {
  const port = personStorage(async (...args) => {
    try {
      return await connection.withLease(async (lease) => {
        await lease.query("BEGIN");
        try {
          const result = await queryPersonOnLease(lease, ...args);
          await lease.query("COMMIT");
          return result;
        } catch (error) {
          await lease.query("ROLLBACK").catch(() => lease.retire());
          throw error;
        }
      });
    } catch (error) {
      classify(error, args[3]?.version === 2);
    }
  }, options.existingOwnerV2 === true);
  if (options.existingOwnerV2) {
    port.additive = createAdditivePersonPort(connection);
    port.management = createTripPersonManagementPgPort(connection);
  }
  return port;
}

// Internal composition only: the caller owns the transaction and SQL authorization.
export async function withTripPersonCloudCreateOnTransaction<T>(
  lease: CorePgLease,
  work: (storage: TripPersonCloudCreatePort) => Promise<T>,
): Promise<T> {
  let active = true,
    pending = 0,
    retired = false;
  const state = { failure: null as { error: unknown } | null };
  const invalidate = (error: unknown) => {
    state.failure ??= { error };
    if (!retired) {
      retired = true;
      try {
        lease.retire();
      } catch {
        /* Owning transaction still fails closed. */
      }
    }
  };
  const assertActive = () => {
    if (!active) throw new PersonCloudCreateError(503, "PERSON_TRANSACTION_RELEASED");
    if (retired) throw new PersonCloudCreateError(503, "PERSON_TRANSACTION_FAILED");
  };
  const scopedLease: CorePgLease = {
    retire() {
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
  const port = personStorage((...args) => queryPersonOnLease(scopedLease, ...args));
  function run<R>(task: () => Promise<R>): Promise<R> {
    try {
      assertActive();
      if (pending) throw new PersonCloudCreateError(503, "PERSON_TRANSACTION_BUSY");
    } catch (error) {
      invalidate(error);
      const result = Promise.reject<R>(error);
      void result.catch(() => {});
      return result;
    }
    pending++;
    const result = (async () => {
      try {
        return await task();
      } catch (error) {
        invalidate(error);
        classify(error);
      } finally {
        pending--;
      }
    })();
    void result.catch(invalidate);
    return result;
  }
  const bounded: TripPersonCloudCreatePort = Object.freeze({
    create: (actor: string, request: PersonCloudCreateCommand) =>
      run(() => port.create(actor, request)),
    receipt: (actor: string, trip: string, operation: string) =>
      run(() => port.receipt(actor, trip, operation)),
  });
  try {
    const result = await work(bounded);
    if (pending) throw new PersonCloudCreateError(503, "PERSON_TRANSACTION_WORK_PENDING");
    if (state.failure) throw state.failure.error;
    return result;
  } catch (error) {
    active = false;
    invalidate(error);
    classify(state.failure?.error);
  } finally {
    active = false;
  }
}
