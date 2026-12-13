import { z } from "zod";
import {
  parseTargetedMemberLinkResult,
  targetedMemberLinkInput,
  type TargetedMemberLinkAuthority,
} from "../../src/data/api/targetedMemberLinkContracts";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import { claimResolutionScopeSchema } from "../../src/data/api/claimResolutionContracts";
import {
  createClaimResolutionCore,
  type ClaimResolutionOwningEffects,
  type ClaimResolutionStorage,
} from "./tripClaimResolutionCore";

import type { CorePgConnection } from "./tripCoreV2PgStorage";

const prepared = z.strictObject({ personId: coreUuid, replay: z.boolean() });
export class TargetedMemberLinkDenied extends Error {}

export function createTargetedMemberLinkAuthority(
  storage: ClaimResolutionStorage,
  effects: ClaimResolutionOwningEffects,
  connection: CorePgConnection,
  assertOpen = () => {},
): TargetedMemberLinkAuthority {
  return (scopeInput, actionInput) => {
    const scope = claimResolutionScopeSchema.parse(scopeInput);
    const { action, ...payload } = targetedMemberLinkInput.parse(actionInput);
    if (action === "SEARCH") {
      // Pure read: no Claim/Trip write lock while typing or waiting for search.
      assertOpen();
      return connection.withLease(async (lease) => {
        await lease.query("BEGIN READ ONLY");
        try {
          const { rows } = await lease.query(
            "SELECT public.trip_targeted_member_link('search',$1::uuid,$2::uuid,$3::jsonb) AS result",
            [scope.actorAccountId, scope.tripId, JSON.stringify(payload)],
          );
          assertOpen();
          if (rows.length !== 1 || !("result" in rows[0]))
            throw Error("MEMBER_LINK_RESULT_MISSING");
          return rows[0].result === null
            ? null
            : parseTargetedMemberLinkResult(scope, actionInput, rows[0].result);
        } finally {
          // CorePg ends each lease only after an explicit transaction terminator.
          await lease.query("ROLLBACK").catch((error) => {
            lease.retire();
            throw error;
          });
        }
      });
    }
    return storage.atomic(scope, async (tx) => {
      const call = async (method: string) => {
        const { rows } = await tx.lease.query(
          "SELECT public.trip_targeted_member_link($1::text,$2::uuid,$3::uuid,$4::jsonb) AS result",
          [method, scope.actorAccountId, scope.tripId, JSON.stringify(payload)],
        );
        if (rows.length !== 1 || !("result" in rows[0]))
          throw Error("MEMBER_LINK_RESULT_MISSING");
        return rows[0].result;
      };
      if (action !== "ACCEPT") {
        const result = await call(action.toLowerCase());
        return result === null
          ? null
          : parseTargetedMemberLinkResult(scope, actionInput, result);
      }
      if (actionInput.action !== "ACCEPT") throw Error("MEMBER_LINK_INPUT_MISMATCH");
      const { operationId, inviteId, personId } = actionInput;
      const target = prepared.nullable().parse(await call("prepare"));
      if (!target || target.personId !== personId) throw new TargetedMemberLinkDenied();
      if (target.replay) {
        const original = await tx.receipt(operationId);
        return parseTargetedMemberLinkResult(scope, actionInput, original?.body);
      }
      // The normal directed Claim engine must use the same lease as prepare and consume.
      const core = createClaimResolutionCore(
        {
          atomic: (binding, work) => {
            if (
              binding.actorAccountId !== scope.actorAccountId ||
              binding.tripId !== scope.tripId
            )
              throw Error("MEMBER_LINK_SCOPE");
            return work(tx);
          },
        },
        effects,
        true,
      )!;
      const selection = {
        inviteId,
        requestId: operationId,
        requestedPersonId: personId,
        acceptDirectedAccount: true as const,
      };
      const preview = await core.previewPendingClaim(scope, selection);
      if (!preview?.acceptDirectedAccount) throw new TargetedMemberLinkDenied();
      const result = await core.submitPendingClaim(scope, {
        ...selection,
        kind: "SUBMIT_PENDING_CLAIM",
        operationId,
        expectedRevision: null,
        explicitConsent: true,
        expectedPreviewDigest: preview.previewDigest,
      });
      if (result.status !== "RECORDED") throw new TargetedMemberLinkDenied();
      const receipt = parseTargetedMemberLinkResult(scope, actionInput, result.receipt);
      z.literal(true).parse(await call("consume"));
      return receipt;
    });
  };
}
