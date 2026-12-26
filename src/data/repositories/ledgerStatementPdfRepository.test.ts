import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { migrations } from "@/data/db/migrations";
import { fixtureAsOf, fixtureId, syntheticStatementSources } from "@/domain/ledger/statementPdf/__fixtures__/synthetic";
import { createLedgerReadRepository } from "./ledgerReadRepository";
import { applyFinalizedSettlement } from "./ledgerSettlementRepository";
import { createLedgerStatementPdfRepository } from "./ledgerStatementPdfRepository";

const { finalized, preview } = syntheticStatementSources(7, 3);
const accountId = fixtureId(999);
const context = { accountId, tripId: finalized.journeyId, generation: getAccountGeneration() };
const source = { kind: "final", id: finalized.id, revision: finalized.revision } as const;
const capabilities = {
  canRead: true, canCreateExpense: false, canEditOwnExpense: false, canCorrectAnyExpense: false,
  canSuggestCorrection: false, canResolveOwnExpenseConflict: false,
};
async function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const migration of migrations) sqlite.exec(migration.sql);
  const sql = {
    getFirstAsync: async (query: string, ...args: string[]) => sqlite.prepare(query).get(...args) ?? null,
    getAllAsync: async (query: string, ...args: string[]) => sqlite.prepare(query).all(...args),
    runAsync: async (query: string, ...args: string[]) => sqlite.prepare(query).run(...args),
    withTransactionAsync: async (body: () => Promise<void>) => body(),
    withExclusiveTransactionAsync: async (body: (tx: unknown) => Promise<void>) => body(sql),
  } as unknown as Parameters<typeof createLedgerStatementPdfRepository>[0];
  sqlite.prepare(`INSERT INTO ledger_journeys
    (journey_id, settlement_currency, settlement_scale, valuation_policy, updated_at, title)
    VALUES (?, 'NZD', 2, 'REFERENCE_RATE', ?, 'Fixture Harbour')`).run(context.tripId, fixtureAsOf);
  for (const member of finalized.balances) {
    sqlite.prepare(`INSERT INTO ledger_members (id, journey_id, display_name, status, updated_at)
      VALUES (?, ?, ?, ?, ?)`).run(member.memberId, context.tripId, member.displayNameSnapshot,
        member.memberId === fixtureId(1) ? "linked" : "unlinked", fixtureAsOf);
  }
  sqlite.prepare(`INSERT INTO ledger_actor_context (user_id, journey_id, role, capabilities_json, updated_at, member_id)
    VALUES (?, ?, 'traveler', ?, ?, ?)`).run(accountId, context.tripId, JSON.stringify(capabilities), fixtureAsOf, fixtureId(1));
  sqlite.prepare(`INSERT INTO ledger_sync_cursors (user_id, journey_id, cursor, server_time, updated_at)
    VALUES (?, ?, 'fixture-cursor', ?, ?)`).run(accountId, context.tripId, fixtureAsOf, fixtureAsOf);
  await applyFinalizedSettlement(sql, finalized);
  const assertCurrent = vi.fn(async (current: typeof context) => {
    if (current.accountId !== accountId || current.generation !== context.generation) throw new Error("ACCOUNT_CHANGED");
  });
  const isReadDenied = vi.fn(() => false);
  const readPreview = vi.fn(() => preview);
  const repo = createLedgerStatementPdfRepository(sql, { assertCurrent, isReadDenied, readPreview });
  return { sqlite, repo, isReadDenied, readPreview, assertCurrent, sql };
}

it("lets a linked read-only traveler export the full statement and an unlinked person's individual statement", async () => {
  const { sqlite, repo } = await setup();
  try {
    const choices = await repo.choices(context, source);
    expect(choices.members).toHaveLength(7);
    const request = { source, language: "zh-Hans" as const, generatedAt: fixtureAsOf };
    const full = await repo.statement(context, { ...request, scope: "FULL" });
    expect(full.expenseCount).toBe(3);
    expect(full.members.some(member => member.name === "李安")).toBe(true);
    expect(full.members[0].expenses[0].description).toBeNull();
    const personal = await repo.statement(context, { ...request, scope: "INDIVIDUAL", memberId: fixtureId(3) });
    expect(personal.members.map(member => member.name)).toEqual(["李安"]);
    await expect(repo.statement(context, { ...request, scope: "INDIVIDUAL", memberId: fixtureId(888) })).rejects.toThrow("STATEMENT_FORBIDDEN");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM sync_operations").get()?.n).toBe(0);
  } finally { sqlite.close(); }
});

it("rechecks the exact account, Trip, financial version and observed deny fencing", async () => {
  const { sqlite, repo, assertCurrent, isReadDenied } = await setup();
  try {
    await expect(repo.choices({ ...context, accountId: fixtureId(444) }, source)).rejects.toThrow("ACCOUNT_CHANGED");
    await expect(repo.choices({ ...context, tripId: fixtureId(444) }, source)).rejects.toThrow("STATEMENT_FORBIDDEN");
    await expect(repo.choices(context, { ...source, revision: 1 })).rejects.toThrow("STATEMENT_SYNC_REQUIRED");
    assertCurrent.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("ACCOUNT_CHANGED"));
    await expect(repo.choices(context, source)).rejects.toThrow("ACCOUNT_CHANGED");
    isReadDenied.mockReturnValueOnce(false).mockReturnValueOnce(true);
    await expect(repo.choices(context, source)).rejects.toThrow("STATEMENT_FORBIDDEN");
    sqlite.prepare("UPDATE ledger_members SET status='unlinked' WHERE id=?").run(fixtureId(1));
    await expect(repo.choices(context, source)).rejects.toThrow("STATEMENT_FORBIDDEN");
  } finally { sqlite.close(); }
});

it("uses only a matching in-memory preview and fails closed once its Ledger grant is lost", async () => {
  const { sqlite, repo } = await setup();
  try {
    const ref = { kind: "preview", digest: preview.inputDigest, asOf: preview.sourceAsOf } as const;
    expect((await repo.choices(context, ref)).status).toBe("PREVIEW");
    await expect(repo.choices(context, { ...ref, digest: "c".repeat(64) })).rejects.toThrow("STATEMENT_SYNC_REQUIRED");
    sqlite.prepare("UPDATE ledger_actor_context SET capabilities_json=? WHERE user_id=?")
      .run(JSON.stringify({ ...capabilities, canRead: false }), accountId);
    await expect(repo.choices(context, ref)).rejects.toThrow("STATEMENT_FORBIDDEN");
  } finally { sqlite.close(); }
});

it("retains partial payment amounts from SQLite and never reopens a cancelled transfer", async () => {
  const { sqlite, repo } = await setup();
  const request = { source, scope: "FULL", language: "en", generatedAt: fixtureAsOf } as const;
  try {
    const plan = finalized.transfers[0];
    let current = await repo.statement(context, request);
    expect(current.transfers[0]).toMatchObject({
      confirmed: plan.confirmedDischarge.minor,
      available: plan.availableToReport.minor,
      awaiting: plan.awaitingAmount.minor,
    });
    expect(JSON.stringify(current)).not.toContain("PRIVATE payment note");
    const awaiting = plan.payments.find(row => row.status === "AWAITING_CONFIRMATION")!;
    sqlite.prepare("DELETE FROM ledger_settlement_payments WHERE id=?").run(awaiting.id);
    await expect(repo.statement(context, request)).rejects.toThrow("STATEMENT_SYNC_REQUIRED");
    sqlite.prepare("UPDATE ledger_settlement_transfers SET status='CANCELLED' WHERE id=?").run(plan.id);
    current = await repo.statement(context, request);
    expect(current.transfers[0]).toMatchObject({ status: "CANCELLED", available: 0 });
    sqlite.prepare("UPDATE ledger_settlement_payments SET sync_status='PENDING' WHERE transfer_id=?").run(plan.id);
    await expect(repo.statement(context, request)).rejects.toThrow("STATEMENT_SYNC_REQUIRED");
  } finally { sqlite.close(); }
});

it("keeps the authoritative read denial after reconstructing the repository", async () => {
  const { sqlite, sql } = await setup();
  try {
    const ledger = createLedgerReadRepository(sql, async () => accountId);
    await ledger.recordReadDenial(context);
    const reopened = createLedgerStatementPdfRepository(sql, {
      assertCurrent: async () => {},
      readPreview: () => preview,
    });
    await expect(reopened.choices(context, source)).rejects.toThrow("STATEMENT_FORBIDDEN");
  } finally { sqlite.close(); }
});
