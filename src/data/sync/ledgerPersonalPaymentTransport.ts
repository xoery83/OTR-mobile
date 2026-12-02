import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import { ApiClientError, createApiClient } from "@/data/api/client";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import {
  createPersonalSettlementPaymentRequestSchema,
  deletePersonalSettlementPaymentRequestSchema,
  personalSettlementPaymentListResponseSchema,
  personalSettlementPaymentOperationResultSchema,
  personalSettlementPaymentMutationResponseSchema,
  updatePersonalSettlementPaymentRequestSchema,
  type CreatePersonalSettlementPaymentRequest,
  type DeletePersonalSettlementPaymentRequest,
  type UpdatePersonalSettlementPaymentRequest,
} from "@/data/api/ledgerSettlementContracts";
import { ledgerChangesResponseSchema } from "@/data/api/ledgerReadContracts";
import { readLocalSession } from "@/data/auth/authRepository";

type Dependencies = {
  readSession?: typeof readLocalSession;
  createClient?: (accessToken: string) => ReturnType<typeof createApiClient>;
};

async function client(dependencies: Dependencies, context?: AccountRequestContext) {
  if (!dependencies.readSession && !dependencies.createClient)
    return createAuthenticatedApiClient({}, undefined, context);
  const session = await (dependencies.readSession ?? readLocalSession)();
  if (!session?.accessToken)
    throw new ApiClientError(
      "Authentication is unavailable.",
      "http",
      401,
      "AUTH_REQUIRED",
    );
  if (context)
    await assertAccountRequestContext(
      context,
      async () => session.identity?.userId ?? "",
    );
  return (
    dependencies.createClient ?? ((token) => createApiClient({ accessToken: token }))
  )(session.accessToken);
}

export function createLedgerPersonalPaymentTransport(
  dependencies: Dependencies = {},
  context?: AccountRequestContext,
) {
  return {
    async create(
      journeyId: string,
      input: CreatePersonalSettlementPaymentRequest,
      idempotencyKey: string,
    ) {
      return (await client(dependencies, context)).post(
        `/v2/trips/${journeyId}/ledger/personal-payments`,
        createPersonalSettlementPaymentRequestSchema.parse(input),
        personalSettlementPaymentMutationResponseSchema,
        { "Idempotency-Key": idempotencyKey },
      );
    },
    async update(
      journeyId: string,
      id: string,
      input: UpdatePersonalSettlementPaymentRequest,
      idempotencyKey: string,
    ) {
      return (await client(dependencies, context)).patch(
        `/v2/trips/${journeyId}/ledger/personal-payments/${id}`,
        updatePersonalSettlementPaymentRequestSchema.parse(input),
        personalSettlementPaymentMutationResponseSchema,
        { "Idempotency-Key": idempotencyKey },
      );
    },
    async remove(
      journeyId: string,
      id: string,
      input: DeletePersonalSettlementPaymentRequest,
      idempotencyKey: string,
    ) {
      return (await client(dependencies, context)).delete(
        `/v2/trips/${journeyId}/ledger/personal-payments/${id}`,
        deletePersonalSettlementPaymentRequestSchema.parse(input),
        personalSettlementPaymentMutationResponseSchema,
        { "Idempotency-Key": idempotencyKey },
      );
    },
    async readOperation(journeyId: string, id: string, idempotencyKey: string, exactKey = false) {
      const path = `/v2/trips/${journeyId}/ledger/operations/${encodeURIComponent(idempotencyKey)}`;
      try {
        return await (await client(dependencies, context)).get(
          `${path}?kind=PERSONAL_PAYMENT&targetId=${encodeURIComponent(id)}${exactKey ? "&exactKey=1" : ""}`,
          personalSettlementPaymentOperationResultSchema,
        );
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 403)
          throw new ApiClientError("Personal Payment receipt access was denied.", "http", 403, "TRIP_READ_FORBIDDEN");
        if (error instanceof ApiClientError && error.status === 400 && error.code === "INVALID_PAYLOAD")
          throw new Error("Personal Payment receipt lookup is unavailable.", { cause: error });
        throw error;
      }
    },
    async list(journeyId: string, includeDeleted = true) {
      return (await client(dependencies, context)).get(
        `/v2/trips/${journeyId}/ledger/personal-payments?includeDeleted=${includeDeleted}`,
        personalSettlementPaymentListResponseSchema,
      );
    },
    async changes(journeyId: string, cursor: string | null) {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      return (await client(dependencies, context)).get(
        `/v2/trips/${journeyId}/ledger/personal-payments/changes${query}`,
        ledgerChangesResponseSchema,
      );
    },
  };
}
