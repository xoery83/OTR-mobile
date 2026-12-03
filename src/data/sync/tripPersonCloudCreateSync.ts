import { createAuthenticatedApiClient } from "../api/authenticatedClient";
import { ApiClientError } from "../api/client";
import {
  captureAccountRequestContext,
  assertAccountRequestContext,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import {
  personCloudCreateKind,
  personCloudCreateWireSchema,
  personCloudCreateWireReceiptSchema,
  personCloudCreateVersionHeader,
  personAdditiveReceiptMissing,
  type PersonCloudCreateWire,
  type PersonCloudCreateWireReceipt,
} from "@/domain/trip/tripPersonCloudCreate";
import type { createTripPersonCloudCreateRepository, ExistingTravelerAuthority } from "../repositories/tripPersonCloudCreateRepository";
import type { SyncWorker } from "./syncEngine";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
export type PersonCloudTransport = {
  receipt(
    scope: AccountRequestContext,
    operationId: string,
    version?: 3,
  ): Promise<PersonCloudCreateWireReceipt | null>;
  create(
    scope: AccountRequestContext,
    request: PersonCloudCreateWire,
  ): Promise<PersonCloudCreateWireReceipt>;
};
export function createPersonCloudTransport(
  account: () => Promise<string>,
  enabled: () => boolean,
  checkTrip?: (scope: AccountRequestContext) => Promise<void>,
): PersonCloudTransport {
  const guard = async (scope: AccountRequestContext) => {
    await assertAccountRequestContext(scope, account);
    if (!enabled()) throw Error("PERSON_PORT_CLOSED");
    await checkTrip?.(scope);
  };
  return {
    async receipt(scope, operation, version) {
      await guard(scope);
      try {
        const result = await createAuthenticatedApiClient(
          {
            fetchImplementation: async (input, init) => {
              await guard(scope);
              const response = await fetch(input, init);
              await guard(scope);
              return response;
            },
          },
          undefined,
          scope,
        );
        const path = `/v2/trips/${scope.tripId}/person-create-operations/${operation}`;
        const receipt = version === 3
          ? await result.get(path, personCloudCreateWireReceiptSchema, { [personCloudCreateVersionHeader]: "3" })
          : await result.get(path, personCloudCreateWireReceiptSchema);
        if ((receipt.receiptVersion === 3) !== (version === 3))
          throw Error("PERSON_RECEIPT_WIRE_MISMATCH");
        await guard(scope);
        return receipt;
      } catch (e) {
        await guard(scope);
        if (e instanceof ApiClientError && e.status === 404) {
          const missing = version === 3 ? personAdditiveReceiptMissing : "PERSON_CREATE_NOT_FOUND";
          if (e.code === missing) return null;
          if (version === 3 && e.code === "PERSON_CREATE_NOT_FOUND") {
            throw new ApiClientError("Additive Person endpoint unavailable", "http", 503, "PERSON_CREATE_V3_CLOSED");
          }
        }
        throw e;
      }
    },
    async create(scope, request) {
      await guard(scope);
      const result = await createAuthenticatedApiClient(
        {
          fetchImplementation: async (input, init) => {
            await guard(scope);
            const response = await fetch(input, init);
            await guard(scope);
            return response;
          },
        },
        undefined,
        scope,
      ).post(
        `/v2/trips/${scope.tripId}/people`,
        request,
        personCloudCreateWireReceiptSchema,
        {
          "Idempotency-Key": request.operationId,
          ...(request.version === 3 ? { [personCloudCreateVersionHeader]: "3" } : {}),
        },
      );
      await guard(scope);
      return result;
    },
  };
}
export function createPersonCloudSyncWorker(
  repository: Pick<ReturnType<typeof createTripPersonCloudCreateRepository>, "accept">,
  transport: PersonCloudTransport,
  account: () => Promise<string>,
): SyncWorker {
  return {
    async push(op) {
      if (
        op.entityType !== "TRIP_PERSON" ||
        op.operationType !== personCloudCreateKind ||
        op.id !== op.idempotencyKey ||
        !op.tripId
      )
        throw Error("PERSON_QUEUE_BINDING");
      const scope = await captureAccountRequestContext(op.tripId, account);
      if (scope.accountId !== op.ownerUserId) throw Error("PERSON_ACCOUNT_CHANGED");
      const request = personCloudCreateWireSchema.parse(JSON.parse(op.payloadJson));
      if (
        request.personId !== op.entityId ||
        request.operationId !== op.id ||
        request.tripId !== op.tripId
      )
        throw Error("PERSON_QUEUE_BINDING");
      const requestJson = canonicalCoreJson(request as unknown as Json);
      const matchesOriginal = (receipt: PersonCloudCreateWireReceipt) =>
        receipt.receiptVersion === request.version &&
        receipt.actorAccountId === scope.accountId &&
        canonicalCoreJson(receipt.request as unknown as Json) === requestJson;
      const readOriginal = () => request.version === 3
        ? transport.receipt(scope, op.id, 3)
        : transport.receipt(scope, op.id);
      let readback = await readOriginal();
      await assertAccountRequestContext(scope, account);
      if (!readback) {
        const submitted = await transport.create(scope, request);
        await assertAccountRequestContext(scope, account);
        if (!matchesOriginal(submitted)) throw Error("PERSON_READBACK_MISMATCH");
        try {
          readback = await readOriginal();
        } catch (error) {
          // A matching POST receipt permits one fast recheck of the authoritative read.
          if (!(error instanceof ApiClientError) || error.status !== 503 ||
              error.code !== "PERSON_CREATE_UNAVAILABLE") throw error;
          await assertAccountRequestContext(scope, account);
          readback = await readOriginal();
        }
        await assertAccountRequestContext(scope, account);
        if (!readback ||
            canonicalCoreJson(submitted as unknown as Json) !==
              canonicalCoreJson(readback as unknown as Json))
          throw Error("PERSON_READBACK_MISMATCH");
      }
      if (!matchesOriginal(readback)) throw Error("PERSON_READBACK_MISMATCH");
      await repository.accept(readback, scope);
    },
  };
}

// Search the old result even when the rejection cannot be safely superseded.
export async function reconcileRejectedPersonCreate(
  repository: Pick<ReturnType<typeof createTripPersonCloudCreateRepository>,
    "readRejectedTraveler" | "retainTravelerReplacement" | "accept">,
  transport: Pick<PersonCloudTransport, "receipt">,
  scope: AccountRequestContext,
  operationId: string,
  refreshAuthority: (personId: string) => Promise<ExistingTravelerAuthority | null>,
  shouldYieldRecovery?: () => boolean,
) {
  const original = await repository.readRejectedTraveler(scope, operationId);
  if (!original || shouldYieldRecovery?.()) return null;
  const authority = await refreshAuthority(original.personId).then(
    (value) => ({ value, refreshed: true as const }),
    (error: unknown) => ({ error, refreshed: false as const }),
  );
  if (shouldYieldRecovery?.()) return null;
  // This query follows the authority snapshot: if the old CAS became obsolete,
  // the owning Trip lock on receipt lookup drains any earlier attempt first.
  const receipt = await transport.receipt(scope, operationId);
  if (receipt) {
    if (receipt.receiptVersion !== 2 || receipt.actorAccountId !== scope.accountId ||
        canonicalCoreJson(receipt.request as unknown as Json) !== canonicalCoreJson(original as unknown as Json))
      throw Error("PERSON_READBACK_MISMATCH");
    await repository.accept(receipt, scope);
    return null;
  }
  if (!authority.refreshed) throw authority.error;
  if (!authority.value || shouldYieldRecovery?.()) return null;
  return (await repository.retainTravelerReplacement(scope, original, authority.value))?.operationId ?? null;
}

export async function resumePersonCloudCreate(
  repository: Pick<ReturnType<typeof createTripPersonCloudCreateRepository>,
    "resume" | "readUnsentTravelerWithReplacedDependency" | "retainTravelerReplacement">,
  scope: AccountRequestContext,
  operationId: string,
  readAuthority: (personId: string) => Promise<ExistingTravelerAuthority | null>,
) {
  if (await repository.resume(scope, operationId)) return operationId;
  const original = await repository.readUnsentTravelerWithReplacedDependency(scope, operationId);
  if (!original) return null;
  const authority = await readAuthority(original.personId);
  if (!authority) return null;
  const successor = await repository.retainTravelerReplacement(scope, original, authority, "UNSENT_DEPENDENT");
  return successor?.operationId ?? null;
}
