import { z } from "zod";
import { createAuthenticatedApiClient } from "./authenticatedClient";
import { ApiClientError, type ApiClientOptions } from "./client";
import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { rosterSnapshotSchema } from "@/domain/trip/tripPersonCloudCreate";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import {
  coreMemberRevokeCommandSchema, coreOrganizerCommandSchema,
  coreMemberAccessInputSchema, memberAccessCommandPersonHeader,
  validateCoreMemberAccessReceipt,
  type CoreMemberAccessCommand,
} from "@/domain/trip/tripCoreMemberAccess";
import type { ImportHash } from "@/domain/trip/flightImportReview";

const full = z.strictObject({
  projection: z.literal("FULL"),
  domainReceiptId: coreUuid,
  receipt: z.unknown(),
});

// Existing Core command/original Receipt routes only. No retry, queue or B cache mutation.
export function createMemberRemovalTransport(
  account: () => Promise<string>,
  hash: ImportHash,
  options: Omit<ApiClientOptions, "accessToken" | "accessTokenProvider"> = {},
  tokenProvider?: Parameters<typeof createAuthenticatedApiClient>[1],
) {
  async function resolveMemberRemovalInput(context: AccountRequestContext, personId: string) {
    context = Object.freeze({ ...context });
    coreUuid.parse(personId);
    await assertAccountRequestContext(context, account);
    const client = createAuthenticatedApiClient(options, tokenProvider, context);
    const roster = await client.get(
      `/v2/trips/${context.tripId}/people`,
      rosterSnapshotSchema.safeExtend({ memberAccess: coreMemberAccessInputSchema.nullable() }),
      { [memberAccessCommandPersonHeader]: personId },
    );
    const input = roster.memberAccess;
    if (roster.actorAccountId !== context.accountId || roster.tripId !== context.tripId ||
      !roster.complete ||
      roster.rosterHash !== await coreHashValue("otr-trip-roster-v1", {
        actorAccountId: context.accountId, tripId: context.tripId, people: roster.people,
      }, hash) ||
      (input && (input.actorAccountId !== context.accountId || input.tripId !== context.tripId ||
        input.personId !== personId || input.targetAccountId === context.accountId ||
        roster.people.filter(person => person.role === "OWNER").length !== 1 ||
        roster.people.filter(person => person.personId === personId && person.role !== "OWNER").length !== 1)))
      throw Error("MEMBER_ACCESS_RESULT_BINDING");
    await assertAccountRequestContext(context, account);
    return input && {
      ...input,
      targetIsOrganizer: roster.people.some(person => person.personId === personId && person.role === "ORGANIZER"),
    };
  }

  async function request(
    context: AccountRequestContext,
    input: CoreMemberAccessCommand,
    recover: boolean,
  ) {
    context = Object.freeze({ ...context });
    const command = z.union([coreMemberRevokeCommandSchema, coreOrganizerCommandSchema]).parse(input);
    coreUuid.parse(context.accountId);
    coreUuid.parse(context.tripId);
    await assertAccountRequestContext(context, account);
    if (
      command.tripId !== context.tripId ||
      command.payload.targetAccountId === context.accountId
    )
      throw Error("MEMBER_REMOVAL_SCOPE_MISMATCH");
    const client = createAuthenticatedApiClient(
      {
        ...options,
        maxResponseBytes: 16384,
        fetchImplementation: async (url, init) => {
          await assertAccountRequestContext(context, account);
          return (options.fetchImplementation ?? fetch)(url, {
            ...init,
            redirect: "error",
          });
        },
      },
      tokenProvider,
      context,
    );
    const path = `/v2/trips/${context.tripId}/core`;
    const headers = { "X-OTR-Core-Contract-Version": "2" };
    try {
      const projection = recover
        ? await client.get(`${path}/operations/${command.operationId}`, full, headers)
        : await client.post(`${path}/commands`, command, full, headers);
      await assertAccountRequestContext(context, account);
      const receipt = await validateCoreMemberAccessReceipt(
        projection.receipt,
        context.accountId,
        context.tripId,
        command.operationId,
        hash,
        command,
      );
      await assertAccountRequestContext(context, account);
      return { ...projection, receipt };
    } catch (error) {
      await assertAccountRequestContext(context, account);
      if (recover && error instanceof ApiClientError && error.status === 404) return null;
      throw error;
    }
  }
  return {
    resolveMemberRemovalInput,
    execute: (context: AccountRequestContext, command: CoreMemberAccessCommand) =>
      request(context, command, false),
    recover: (context: AccountRequestContext, command: CoreMemberAccessCommand) =>
      request(context, command, true),
  };
}
