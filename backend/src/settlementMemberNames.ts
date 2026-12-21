import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { settlementMemberNameSchema } from "../../src/data/api/ledgerSettlementContracts";
import { BackendError } from "./app";
import type {
  SettlementInputSnapshot,
  SettlementMemberSnapshot,
} from "../../src/domain/ledger/settlement";

export type SettlementMemberName = z.infer<typeof settlementMemberNameSchema>;

export async function resolveSettlementMemberNames(
  service: SupabaseClient,
  actorUser: string,
  tripId: string,
  members: SettlementMemberSnapshot[],
  requiredMemberIds: string[],
) {
  const ids = [...new Set(requiredMemberIds)].sort();
  const tripNames = new Map(members.map((member) => [member.memberId, member.displayNameSnapshot]));
  const names = new Map<string, SettlementMemberName>();
  for (const memberId of ids) {
    const parsed = settlementMemberNameSchema.safeParse({
      memberId,
      displayName: tripNames.get(memberId),
      source: "TRIP_MEMBER",
    });
    if (parsed.success) names.set(memberId, parsed.data);
  }

  const missing = new Set(ids.filter((id) => !names.has(id)));
  if (missing.size) {
    const result = await service.rpc("ledger_settlement_member_names", {
      actor_user: actorUser,
      target_journey: tripId,
      target_members: [...missing],
    });
    if (result.error?.code === "42501")
      throw new BackendError(403, "TRIP_READ_FORBIDDEN", "Trip read access is required.");
    if (result.error)
      throw new BackendError(503, "BACKEND_UNAVAILABLE", "Settlement member names are temporarily unavailable.");
    const found = z.array(settlementMemberNameSchema).parse(result.data);
    for (const name of found) {
      if (!missing.delete(name.memberId)) throw new Error("Settlement member name scope mismatch.");
      names.set(name.memberId, name);
    }
  }

  const evidence = ids.flatMap((id) => {
    const name = names.get(id);
    return name ? [name] : [];
  });
  return {
    evidence,
    unresolved: missing.size > 0,
    label<T extends SettlementMemberSnapshot>(member: T): T {
      return { ...member, displayNameSnapshot: names.get(member.memberId)?.displayName ?? "" };
    },
  };
}

export function settlementInputMemberIds(inputs: SettlementInputSnapshot[]) {
  return inputs.flatMap(({ payer, splits }) => [
    payer.memberId,
    ...splits.map(({ member }) => member.memberId),
  ]);
}

export function nameSettlementInputs(
  inputs: SettlementInputSnapshot[],
  label: (member: SettlementMemberSnapshot) => SettlementMemberSnapshot,
) {
  return inputs.map((input) => ({
    ...input,
    payer: label(input.payer),
    splits: input.splits.map((split) => ({ ...split, member: label(split.member) })),
  }));
}
