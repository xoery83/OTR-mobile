import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ledgerHouseholdSchema } from "../../src/data/api/ledgerReadContracts";
import { ledgerHouseholdDto, readAllJourneyExpenses } from "./supabaseGateway";

describe("Journey bootstrap pagination", () => {
  it("projects canonical household weights without mixing memberships", () => {
    const id = "10000000-0000-4000-8000-000000000001";
    const adult = "20000000-0000-4000-8000-000000000001";
    const child = "20000000-0000-4000-8000-000000000002";
    const household = {
      id, name: "Family", display_order: 1, updated_at: "2026-12-20T07:00:00Z",
    };
    const result = ledgerHouseholdDto(household, [
      { household_id: id, member_id: adult, share_units: 1000 },
      { household_id: id, member_id: child, share_units: 500 },
      { household_id: "other", member_id: "another member", share_units: 2000 },
    ]);
    expect(ledgerHouseholdSchema.parse(result)).toMatchObject({
      memberIds: [adult, child],
      memberShares: [{ memberId: adult, shareUnits: 1000 }, { memberId: child, shareUnits: 500 }],
    });
    const { memberShares, ...legacy } = result;
    expect(ledgerHouseholdSchema.parse(legacy)).toEqual(legacy);
    expect(ledgerHouseholdSchema.safeParse({
      ...legacy, memberShares: [{ memberId: adult, shareUnits: 1000 }],
    }).success).toBe(false);
  });
  it("reads every Expense beyond the PostgREST row cap", async () => {
    const rows = Array.from({ length: 1_203 }, (_, index) => ({ id: String(index) }));
    const service = {
      from: () => ({
        select() {
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        range(from: number, to: number) {
          return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
        },
      }),
    } as unknown as SupabaseClient;
    const result = await readAllJourneyExpenses(service, "journey");
    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(1_203);
    expect(result.data?.[1_202].id).toBe("1202");
  });
});
