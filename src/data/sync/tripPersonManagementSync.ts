import { coreUuid } from "@/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import {
  tripPersonManagementContext,
  tripPersonManagementReceipt,
  type TripPersonManagementCommand,
  type TripPersonManagementContext,
  type TripPersonManagementReceipt,
} from "@/domain/trip/tripPersonManagement";
import { createAuthenticatedApiClient } from "../api/authenticatedClient";
import { ApiClientError } from "../api/client";
import { assertAccountRequestContext, type AccountRequestContext } from "../auth/accountRequestContext";
import {
  samePersonManagementReceipt,
  type createTripPersonManagementRepository,
} from "../repositories/tripPersonManagementRepository";
import type { SyncWorker } from "./syncEngine";
import { readTripPersonManagementIntent, tripPersonManageKind } from "./tripPersonManagementIntent";

type BeforeSend = () => Promise<void>;

type Transport = {
  context(scope: AccountRequestContext, personId: string): Promise<TripPersonManagementContext>;
  receipt(scope: AccountRequestContext, personId: string, operationId: string): Promise<TripPersonManagementReceipt | null>;
  submit(scope: AccountRequestContext, request: TripPersonManagementCommand, beforeSend: BeforeSend): Promise<TripPersonManagementReceipt>;
};
const json = (value: unknown) => canonicalCoreJson(value as Json);
const path = (scope: AccountRequestContext, personId: string) =>
  `/v2/trips/${coreUuid.parse(scope.tripId)}/people/${coreUuid.parse(personId)}/management`;

export function createTripPersonManagementTransport(
  account: () => Promise<string>,
  enabled: () => boolean,
  checkScope: (scope: AccountRequestContext) => Promise<void>,
): Transport {
  async function guard(scope: AccountRequestContext) {
    await assertAccountRequestContext(scope, account);
    if (!enabled()) throw new Error("PERSON_MANAGEMENT_PORT_CLOSED");
    await checkScope(scope);
  }
  const client = (scope: AccountRequestContext, beforeSend?: BeforeSend) => createAuthenticatedApiClient({
    fetchImplementation: async (url, init) => {
      await guard(scope);
      if (init?.signal?.aborted) throw new Error("PERSON_MANAGEMENT_FETCH_ABORTED");
      if (beforeSend) await beforeSend();
      const response = await fetch(url, init);
      await guard(scope);
      return response;
    },
  }, undefined, scope);
  return {
    async context(scope, personId) {
      await guard(scope);
      const result = await client(scope).get(path(scope, personId), tripPersonManagementContext);
      await guard(scope);
      return result;
    },
    async receipt(scope, personId, operationId) {
      await guard(scope);
      try {
        const result = await client(scope).get(
          `${path(scope, personId)}/operations/${coreUuid.parse(operationId)}`,
          tripPersonManagementReceipt,
        );
        await guard(scope);
        return result;
      } catch (error) {
        await guard(scope);
        if (error instanceof ApiClientError && error.status === 404 &&
            error.code === "PERSON_MANAGEMENT_UNCONFIRMED") return null;
        throw error;
      }
    },
    async submit(scope, request, beforeSend) {
      await guard(scope);
      if (request.tripId !== scope.tripId) throw new Error("PERSON_MANAGEMENT_QUEUE_BINDING");
      const receipt = await client(scope, beforeSend).post(
        path(scope, request.personId), request, tripPersonManagementReceipt,
        { "Idempotency-Key": request.operationId },
      );
      await guard(scope);
      return receipt;
    },
  };
}

export function createTripPersonManagementWorker(
  repository: Pick<ReturnType<typeof createTripPersonManagementRepository>,
    "authenticatedScope" | "assertDispatchScope" | "retainClaim">,
  transport: Transport,
): SyncWorker {
  return {
    async push(op) {
      if (op.entityType !== "TRIP_PERSON" || op.operationType !== tripPersonManageKind ||
          op.id !== op.idempotencyKey || !op.tripId || !op.claimOwner)
        throw new Error("PERSON_MANAGEMENT_QUEUE_BINDING");
      const scope = await repository.authenticatedScope(op.tripId);
      if (scope.accountId !== op.ownerUserId) throw new Error("PERSON_MANAGEMENT_ACCOUNT_CHANGED");
      await repository.assertDispatchScope(scope);
      let intent = readTripPersonManagementIntent(op.payloadJson, {
        operationId: op.id, tripId: scope.tripId, personId: op.entityId,
      });
      const checked = (receipt: TripPersonManagementReceipt) => {
        if (!samePersonManagementReceipt(receipt, scope, intent.request))
          throw new Error("PERSON_MANAGEMENT_RECEIPT_MISMATCH");
        return receipt;
      };
      if (intent.receipt) {
        checked(intent.receipt);
        return;
      }
      const read = () => transport.receipt(scope, op.entityId, op.id);
      const accept = async (receipt: TripPersonManagementReceipt) => {
        await repository.retainClaim(scope, op, intent, { ...intent, receipt: checked(receipt) });
      };
      const original = await read();
      if (original) {
        await accept(original);
        return;
      }
      // An unconfirmed lookup alone does not prove an earlier POST was never applied.
      if (intent.dispatch === "SENT_OR_UNKNOWN") throw new Error("PERSON_MANAGEMENT_OUTCOME_UNKNOWN");

      const freshRequest = async () => {
        const authority = await transport.context(scope, op.entityId);
        const prior = intent.request;
        if (authority.actorAccountId !== scope.accountId || authority.tripId !== scope.tripId ||
            authority.personId !== op.entityId || authority.epoch !== prior.expectedEpoch ||
            authority.personUpdatedAt !== prior.expectedPersonUpdatedAt ||
            authority.accessRevision < prior.expectedAccessRevision)
          throw new ApiClientError("Person changed", "http", 409, "PERSON_MANAGEMENT_STALE");
        if (prior.command === "REMOVE" && !authority.canRemove)
          throw new ApiClientError("Person has references", "http", 409, "PERSON_MANAGEMENT_REFERENCED");
        return { ...prior, expectedAccessRevision: authority.accessRevision };
      };
      const submit = async (request: TripPersonManagementCommand) => {
        try {
          return await transport.submit(scope, request, async () => {
            // The API client's retry after an explicit 401 keeps the exact same wire.
            if (intent.dispatch === "SENT_OR_UNKNOWN") return;
            const next = { request, dispatch: "SENT_OR_UNKNOWN" as const };
            // The token and scope guard have passed. Only fetch remains.
            await repository.retainClaim(scope, op, intent, next);
            intent = next;
          });
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 409 &&
              error.code === "PERSON_MANAGEMENT_STALE" && intent.dispatch === "SENT_OR_UNKNOWN") {
            // This typed response proves the version check rejected the command before applying it.
            const next = { request: intent.request, dispatch: "UNSENT" as const };
            await repository.retainClaim(scope, op, intent, next);
            intent = next;
          }
          throw error;
        }
      };
      const request = await freshRequest();
      let result: TripPersonManagementReceipt;
      try {
        result = await submit(request);
      } catch (error) {
        if (!(error instanceof ApiClientError) || error.status !== 409 || error.code !== "PERSON_MANAGEMENT_STALE") throw error;
        const refreshed = await freshRequest();
        if (refreshed.expectedAccessRevision === request.expectedAccessRevision) throw error;
        result = await submit(refreshed);
      }
      await repository.assertDispatchScope(scope);
      checked(result);
      const receipt = await read();
      if (!receipt || json(checked(receipt)) !== json(result))
        throw new Error("PERSON_MANAGEMENT_OUTCOME_UNKNOWN");
      await accept(receipt);
    },
  };
}
