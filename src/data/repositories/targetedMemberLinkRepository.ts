import { z } from "zod";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import {
  parseTargetedMemberLinkResult,
  targetedMemberLinkAccepted,
  targetedMemberLinkDelivery,
  targetedMemberLinkInput,
  targetedMemberHistoryMatches,
  targetedMemberLinkPreview,
  targetedMemberLinkRevoked,
  type TargetedMemberLinkInput,
} from "@/data/api/targetedMemberLinkContracts";
import {
  assertAccountRequestContext,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import { coreUuid } from "@/domain/trip/tripCoreV2";

export function createTargetedMemberLinkRepository(account: () => Promise<string>) {
  async function send<T>(
    context: AccountRequestContext,
    request: TargetedMemberLinkInput,
    schema: z.ZodType<T>,
  ) {
    const scope = Object.freeze({ ...context });
    const input = targetedMemberLinkInput.parse(request);
    await assertAccountRequestContext(scope, account);
    const client = createAuthenticatedApiClient(
      {
        maxResponseBytes: input.action === "SEARCH" ? 8192 : 4096,
        fetchImplementation: async (url, init) => {
          await assertAccountRequestContext(scope, account);
          return fetch(url, { ...init, redirect: "error", cache: "no-store" });
        },
      },
      undefined,
      scope,
    );
    const value = await client.post(
      `/v2/trips/${coreUuid.parse(scope.tripId)}/targeted-member-link`,
      input,
      schema,
      "operationId" in input ? { "Idempotency-Key": input.operationId } : undefined,
    );
    await assertAccountRequestContext(scope, account);
    if (value !== null)
      parseTargetedMemberLinkResult(
        { actorAccountId: scope.accountId, tripId: scope.tripId },
        input,
        value,
      );
    return value;
  }
  return {
    searchHistory: (scope: AccountRequestContext, query: string) =>
      send(scope, { action: "SEARCH", query }, targetedMemberHistoryMatches),
    current: (scope: AccountRequestContext, personId: string) =>
      send(scope, { action: "CURRENT", personId }, targetedMemberLinkDelivery.nullable()),
    issue: (
      scope: AccountRequestContext,
      personId: string,
      operationId: string,
      replaceInviteId?: string,
    ) =>
      send(
        scope,
        { action: "ISSUE", personId, operationId, replaceInviteId },
        targetedMemberLinkDelivery,
      ),
    revoke: (scope: AccountRequestContext, personId: string, inviteId: string) =>
      send(scope, { action: "REVOKE", personId, inviteId }, targetedMemberLinkRevoked),
    inspect: (scope: AccountRequestContext, inviteId: string, token: string) =>
      send(scope, { action: "INSPECT", inviteId, token }, targetedMemberLinkPreview),
    accept: (
      scope: AccountRequestContext,
      source: { inviteId: string; personId: string; operationId: string; token: string },
    ) =>
      send(
        scope,
        { action: "ACCEPT", ...source, explicitConsent: true },
        targetedMemberLinkAccepted,
      ),
  };
}
