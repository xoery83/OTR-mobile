import { createRequestBoundary, readBoundedJson } from "../../src/data/api/requestBoundary";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "../../src/domain/trip/tripCoreV2Json";
import {
  tripPersonManagementCommand,
  tripPersonManagementContext,
  tripPersonManagementReceipt,
  type TripPersonManagementCommand,
  type TripPersonManagementContext,
  type TripPersonManagementReceipt,
} from "../../src/domain/trip/tripPersonManagement";
import type { CorePgConnection } from "./tripCoreV2PgStorage";

export type TripPersonManagementPort = {
  context(actor: string, trip: string, person: string): Promise<TripPersonManagementContext>;
  execute(actor: string, request: TripPersonManagementCommand): Promise<TripPersonManagementReceipt>;
  receipt(actor: string, trip: string, person: string, operation: string): Promise<TripPersonManagementReceipt | null>;
};

class PersonManagementError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
const sameCommand = (a: TripPersonManagementCommand, b: TripPersonManagementCommand) =>
  canonicalCoreJson(a as Json) === canonicalCoreJson(b as Json);
const postgresFailures: Record<string, [number, string]> = {
  "22023": [400, "PERSON_MANAGEMENT_INVALID"],
  "22P02": [400, "PERSON_MANAGEMENT_INVALID"],
  PM001: [409, "PERSON_MANAGEMENT_STALE"],
  PM002: [409, "PERSON_MANAGEMENT_OPERATION_REUSED"],
  PM003: [404, "PERSON_MANAGEMENT_NOT_FOUND"],
  PM004: [409, "PERSON_MANAGEMENT_CLAIM_PENDING"],
  PM005: [409, "PERSON_MANAGEMENT_REFERENCED"],
};

export function createTripPersonManagementPgPort(connection: CorePgConnection): TripPersonManagementPort {
  async function run<T>(
    actor: string, trip: string, person: string,
    method: "CONTEXT" | "EXECUTE" | "RECEIPT",
    payload: object, validate: (raw: unknown) => T,
  ): Promise<T> {
    try {
      return await connection.withLease(async (lease) => {
        await lease.query("BEGIN");
        try {
          const query = await lease.query(
            "SELECT public.trip_person_manage($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb) AS result",
            [actor, trip, person, method, JSON.stringify(payload)],
          );
          const result = validate(query.rows[0]?.result);
          await lease.query("COMMIT");
          return result;
        } catch (error) {
          await lease.query("ROLLBACK").catch(() => lease.retire());
          throw error;
        }
      });
    } catch (error) {
      const failure = error as { code?: string; message?: string };
      if (failure.code === "42501" && failure.message === "PERSON_MANAGEMENT_FORBIDDEN")
        throw new PersonManagementError(403, "PERSON_MANAGEMENT_FORBIDDEN");
      throw new PersonManagementError(...(postgresFailures[failure.code ?? ""] ??
        [503, "PERSON_MANAGEMENT_UNAVAILABLE"]));
    }
  }
  return {
    context: (actor, trip, person) =>
      run(actor, trip, person, "CONTEXT", {}, (raw) => {
        const result = tripPersonManagementContext.parse(raw);
        if (result.actorAccountId !== actor || result.tripId !== trip || result.personId !== person)
          throw Error("PERSON_MANAGEMENT_CONTEXT_MISMATCH");
        return result;
      }),
    execute: (actor, request) =>
      run(actor, request.tripId, request.personId, "EXECUTE", request, (raw) => {
        const result = tripPersonManagementReceipt.parse(raw);
        if (result.actorAccountId !== actor || !sameCommand(result.request, request))
          throw Error("PERSON_MANAGEMENT_RECEIPT_MISMATCH");
        return result;
      }),
    receipt: (actor, trip, person, operation) =>
      run(actor, trip, person, "RECEIPT", { operationId: operation }, (raw) => {
        if (raw === null) return null;
        const result = tripPersonManagementReceipt.parse(raw);
        if (result.actorAccountId !== actor || result.request.tripId !== trip ||
          result.request.personId !== person || result.request.operationId !== operation)
          throw Error("PERSON_MANAGEMENT_RECEIPT_MISMATCH");
        return result;
      }),
  };
}

const response = (status: number, value: unknown) => new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store", Vary: "Authorization" },
});
const errorResponse = (status: number, code: string) => response(status, { error: { code, message: code } });

export async function tripPersonManagementBoundary(
  request: Request, actor: string, port?: TripPersonManagementPort,
) {
  const url = new URL(request.url);
  const parts = /^\/v2\/trips\/([^/]+)\/people\/([^/]+)\/management(?:\/operations\/([^/]+))?$/.exec(url.pathname);
  const trip = coreUuid.safeParse(parts?.[1]);
  const person = coreUuid.safeParse(parts?.[2]);
  if (!parts || !trip.success || !person.success || url.search || !coreUuid.safeParse(actor).success)
    return errorResponse(400, "PERSON_MANAGEMENT_INVALID");
  if (!port) return errorResponse(503, "PERSON_MANAGEMENT_UNAVAILABLE");

  try {
    if (request.method === "GET") {
      if (!parts[3]) return response(200, await port.context(actor, trip.data, person.data));
      const operation = coreUuid.safeParse(parts[3]);
      if (!operation.success) return errorResponse(400, "PERSON_MANAGEMENT_INVALID");
      const receipt = await port.receipt(actor, trip.data, person.data, operation.data);
      return receipt ? response(200, receipt) : errorResponse(404, "PERSON_MANAGEMENT_UNCONFIRMED");
    }
    if (request.method !== "POST" || parts[3]) return errorResponse(405, "METHOD_NOT_ALLOWED");

    const boundary = createRequestBoundary(15000, request.signal);
    let raw: unknown;
    try {
      raw = await readBoundedJson(new Response(request.body), 8192, boundary);
    } catch {
      return errorResponse(400, "PERSON_MANAGEMENT_INVALID");
    } finally {
      boundary.close();
    }
    const parsed = tripPersonManagementCommand.safeParse(raw);
    if (!parsed.success || parsed.data.tripId !== trip.data || parsed.data.personId !== person.data ||
      request.headers.get("Idempotency-Key") !== parsed.data.operationId)
      return errorResponse(400, "PERSON_MANAGEMENT_INVALID");

    return response(200, await port.execute(actor, parsed.data));
  } catch (error) {
    return error instanceof PersonManagementError
      ? errorResponse(error.status, error.code)
      : errorResponse(503, "PERSON_MANAGEMENT_UNAVAILABLE");
  }
}
