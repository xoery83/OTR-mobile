import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ledgerHouseholdSchema } from "../../src/data/api/ledgerReadContracts";
import { ledgerHouseholdDto, readAllJourneyExpenses, readLedgerHouseholds } from "./supabaseGateway";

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

  it("reads both household relations to completion even if the service caps a page below its requested size", async () => {
    const rows = {
      households: [
        { id: "first", name: "First", display_order: 1, updated_at: "now" },
        { id: "second", name: "Second", display_order: 2, updated_at: "now" },
      ],
      household_members: [
        { household_id: "first", member_id: "adult", share_units: 1000 },
        { household_id: "first", member_id: "child", share_units: 500 },
        { household_id: "second", member_id: "other", share_units: 750 },
      ],
    };
    const requested: Record<string, number[]> = { households: [], household_members: [] };
    let moveDuringRead = false;
    let sequenceReads = 0;
    const service = {
      from(table: keyof typeof rows | "ledger_changes") {
        return {
          select() { return this; },
          eq(field: string, id: string) {
            expect([field, id]).toEqual(["journey_id", "trip"]);
            return this;
          },
          in(field: string, ids: string[]) {
            expect(field).toBe(table === "households" ? "id" : "household_id");
            expect(ids).toEqual(["first", "second"]);
            return this;
          },
          order() { return this; },
          limit(count: number) {
            expect(table).toBe("ledger_changes");
            expect(count).toBe(1);
            sequenceReads += 1;
            return Promise.resolve({
              data: [{ sequence: moveDuringRead && sequenceReads % 2 === 0 ? 5 : 4 }],
              error: null,
            });
          },
          range(offset: number, end: number) {
            if (table === "ledger_changes") throw new Error("Unexpected range call.");
            expect(end).toBe(offset + 499);
            requested[table].push(offset);
            return Promise.resolve({ data: rows[table].slice(offset, offset + 1), error: null });
          },
        };
      },
    } as unknown as SupabaseClient;
    const result = await readLedgerHouseholds(service, "trip", ["first", "second"]);
    expect(requested).toEqual({ households: [0, 1, 2], household_members: [0, 1, 2, 3] });
    expect(result.data?.map((household) => household.memberShares?.map(({ shareUnits }) => shareUnits)))
      .toEqual([[1000, 500], [750]]);
    moveDuringRead = true;
    await expect(readLedgerHouseholds(service, "trip", ["first", "second"]))
      .rejects.toMatchObject({ code: "INVALID_CURSOR" });
  });
});
