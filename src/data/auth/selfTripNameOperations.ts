import { createUuid } from "@/domain/localId";
import {
  parseSelfNicknameCommand,
  type SelfNicknameCommand,
  type SelfNicknameReceipt,
} from "@/domain/trip/tripPersonSelfNickname";
import type {
  SelfNicknameRequestContext,
  SelfTripNicknameRepository,
} from "@/data/repositories/selfTripNicknameRepository";
import type { SecureSessionStorage } from "./authSessionRepository";
import { assertAccountRequestContext, withAccountApplyGate } from "./accountRequestContext";
import { createSelfTripNicknameDraft } from "./selfTripNicknameDraft";

export function createSelfTripNameOperations(
  storage: SecureSessionStorage,
  account: () => Promise<string>,
  repository: SelfTripNicknameRepository,
) {
  const key = (scope: SelfNicknameRequestContext) =>
    `trip-self-nickname-${scope.accountId}-${scope.tripId}-${scope.personId}`;
  const apply = <T>(scope: SelfNicknameRequestContext, action: () => Promise<T>) =>
    withAccountApplyGate(async () => {
      await assertAccountRequestContext(scope, account);
      return action();
    });

  async function stored(scope: SelfNicknameRequestContext) {
    const raw = await storage.getItem(key(scope));
    if (raw === null) return null;
    const { accountId, tripId, personId } = scope;
    return parseSelfNicknameCommand(JSON.parse(raw), { accountId, tripId, personId });
  }

  async function verify(
    scope: SelfNicknameRequestContext,
    original: SelfNicknameCommand,
    receipt: SelfNicknameReceipt,
  ) {
    const observation = await repository.read(scope);
    if (observation.nicknameRevision < receipt.resulting.nicknameRevision ||
        (observation.nicknameRevision === receipt.resulting.nicknameRevision &&
          observation.nickname !== receipt.resulting.nickname))
      throw Error("SELF_NICKNAME_READBACK_PENDING");

    await apply(scope, async () => {
      if ((await stored(scope))?.operationId === original.operationId)
        await storage.deleteItem(key(scope));
    });
    const conflict = observation.nicknameRevision > receipt.resulting.nicknameRevision ||
      receipt.outcome === "REVISION_CONFLICT";
    return { observation, conflict };
  }

  return {
    async read(scope: SelfNicknameRequestContext) {
      const observation = await repository.read(scope);
      const pending = await apply(scope, () => stored(scope));
      return { observation, pending: pending !== null };
    },
    async save(
      scope: SelfNicknameRequestContext,
      observation: Awaited<ReturnType<SelfTripNicknameRepository["read"]>>,
      nickname: string | null,
    ) {
      const draft = await createSelfTripNicknameDraft(account, scope, scope.personId, observation);
      await draft.edit({ nickname });
      const prepared = await draft.prepare(createUuid());
      if (prepared.kind !== "COMMAND") throw Error("SELF_NICKNAME_INTENT_REQUIRED");
      const { original } = prepared;
      await apply(scope, async () => {
        if (await stored(scope)) throw Error("SELF_NICKNAME_ORIGINAL_RETAINED");
        await storage.setItem(key(scope), JSON.stringify(original));
      });
      const { receipt } = await repository.execute(scope, original);
      return verify(scope, original, receipt);
    },
    async recover(scope: SelfNicknameRequestContext) {
      const original = await apply(scope, () => stored(scope));
      if (!original) return null;
      const result = await repository.recover(scope, original);
      if (result.kind === "ABSENT_UNCONFIRMED") return null;
      return verify(scope, original, result.receipt);
    },
  };
}
