import { describe, expect, it } from "vitest";
import { fixtureAsOf, fixtureId, syntheticStatementSources } from "./__fixtures__/synthetic";
import { formatStatementMoney, settlementPdfLayout, statementPdfFilename } from "./layout";
import { expenseRevisionKey, projectStatementPdf } from "./statement";

const { preview, finalized, descriptions } = syntheticStatementSources();
const base = {
  title: "Harbour / Mārahau",
  tripDates: "2026-12-01 – 2026-12-19",
  snapshot: preview,
  snapshotAt: fixtureAsOf,
  generatedAt: "2026-12-21T13:29:51.732Z",
  pending: false,
  access: "GROUP",
  actorMemberId: fixtureId(1),
  scope: "FULL",
  language: "en",
  descriptions,
} as const;

describe("mobile Settlement PDF document", () => {
  it("carries the source amounts once and preserves pre-trip expenses and payer-only entries", () => {
    const full = projectStatementPdf(base);
    expect(full.total).toBe(preview.inputs.reduce((sum, input) => sum + input.settlement.minor, 0));
    expect(full.expenseCount).toBe(36);
    const payer = full.members[0];
    expect(payer.expenses[0]).toMatchObject({ paid: 12201, share: 0, description: { date: "2026-11-22" } });
    expect(payer.expenses.reduce((sum, expense) => sum + expense.paid, 0)).toBe(payer.paid);
    expect(full.transfers.map(row => row.amount)).toEqual(preview.transfers.map(row => row.amount.minor));
    expect(JSON.stringify(full)).not.toContain(fixtureId(1));
    expect(statementPdfFilename(full)).toMatch(/^Harbour _ Mārahau_.*_20261221T132951732Z.pdf$/);
  });

  it("does not put other members' sections or transfers in an individual export", () => {
    const memberId = fixtureId(2);
    const one = projectStatementPdf({ ...base, memberId, scope: "INDIVIDUAL" });
    expect(one.members.map(row => row.name)).toEqual(["Chloé"]);
    expect(one.total).toBeNull();
    expect(one.transfers.every(row => row.from === "Chloé" || row.to === "Chloé")).toBe(true);
    expect(one.members[0].expenses.some(row => row.original?.currency === "JPY")).toBe(true);
    expect(() => projectStatementPdf({ ...base, access: "SELF", scope: "INDIVIDUAL", memberId })).toThrow("STATEMENT_FORBIDDEN");
    expect(() => projectStatementPdf({ ...base, access: "SUMMARY", scope: "FULL" })).toThrow("STATEMENT_FORBIDDEN");
    const summary = projectStatementPdf({ ...base, scope: "SUMMARY", language: "zh-Hans" });
    expect(summary.members.every(row => row.expenses.length === 0)).toBe(true);
    const layout = settlementPdfLayout(summary);
    expect(layout.status).toBe("结算预览 · 仅供核对");
    expect(layout.sections.flatMap(section => section.rows).filter(row => row.target !== undefined).every(row => row.title === "转账")).toBe(true);
  });

  it("keeps names with existing numeric suffixes distinct from generated labels", () => {
    const snapshot = { ...preview, balances: preview.balances.map((row, i) => ({
      ...row, displayNameSnapshot: ["Alex", "alex", "Alex (1)"][i] ?? row.displayNameSnapshot,
    })) };
    const full = projectStatementPdf({ ...base, snapshot });
    expect(full.members.slice(0, 3).map(member => member.name)).toEqual(["Alex (2)", "alex (3)", "Alex (1)"]);
    expect(new Set(full.members.map(member => member.name)).size).toBe(full.members.length);
    const one = projectStatementPdf({ ...base, snapshot, scope: "INDIVIDUAL", memberId: fixtureId(3) });
    expect(one.transfers.every(transfer => transfer.from === "Alex (1)" || transfer.to === "Alex (1)")).toBe(true);
  });

  it("keeps an absent historical revision distinct from today's title and amount", () => {
    const latest = new Map(descriptions);
    latest.delete(expenseRevisionKey(fixtureId(100), 3));
    latest.set(expenseRevisionKey(fixtureId(100), 4), { title: "Private future update", category: "food", date: "2027-01-01" });
    const full = projectStatementPdf({ ...base, snapshot: finalized, descriptions: latest });
    expect(full.members[0].expenses.find(row => row.description === null)?.paid).toBe(12201);
    expect(JSON.stringify(full)).not.toContain("Private future update");
  });

  it("prints original and payment state figures without double-deducting awaiting amounts", () => {
    const active = projectStatementPdf({ ...base, snapshot: finalized });
    const source = finalized.transfers[0];
    expect(active.transfers[0]).toMatchObject({
      amount: source.amount.minor,
      confirmed: source.confirmedDischarge.minor,
      remaining: source.confirmedRemaining.minor,
      available: source.availableToReport.minor,
      awaiting: source.awaitingAmount.minor,
    });
    for (const status of ["SETTLED", "SUPERSEDED"] as const) {
      const historical = projectStatementPdf({ ...base, snapshot: { ...finalized, status } });
      expect(historical.transfers.every(row => row.available === 0)).toBe(true);
      expect(settlementPdfLayout(historical).status).not.toContain("preview");
    }
    for (const status of ["DISPUTED", "CANCELLED"] as const) {
      const [first, ...rest] = finalized.transfers;
      const statement = projectStatementPdf({
        ...base, snapshot: { ...finalized, transfers: [{ ...first, status }, ...rest] },
      });
      expect(statement.transfers[0]).toMatchObject({ status, available: 0 });
    }
    const adjusted = settlementPdfLayout(projectStatementPdf({
      ...base, snapshot: { ...finalized, kind: "ADJUSTMENT", lineageSequence: 1, balances: [],
      adjustmentDeltas: finalized.balances.map(row => ({ ...row, deltaMinor: row.netMinor })) },
    }));
    expect(adjusted.status).toContain("Adjustment round 2");
  });

  it("rejects inconsistent financial evidence, absent identities and unsafe member IDs", () => {
    expect(() => projectStatementPdf({ ...base, snapshot: { ...preview, inputs: preview.inputs.slice(1) } }))
      .toThrow("STATEMENT_INCOMPLETE");
    expect(() => projectStatementPdf({ ...base, snapshot: { ...preview, transfers: [] } }))
      .toThrow("STATEMENT_INCOMPLETE");
    expect(() => projectStatementPdf({ ...base, scope: "INDIVIDUAL", memberId: "unknown" }))
      .toThrow("STATEMENT_FORBIDDEN");
  });

  it.each([[1, 0], [2, 1], [7, 120], [30, 140]])("handles %i members and %i expenses", (memberCount, expenseCount) => {
    const sample = syntheticStatementSources(memberCount, expenseCount);
    const full = projectStatementPdf({ ...base, snapshot: sample.preview, descriptions: sample.descriptions });
    expect(full.members).toHaveLength(memberCount);
    expect(full.expenseCount).toBe(expenseCount);
    expect(settlementPdfLayout(full).sections[0].rows.filter(row => row.style === "directory" && row.target !== undefined)).toHaveLength(memberCount);
  });

  it("preserves the exact decimal scale, signs and zero", () => {
    expect(formatStatementMoney({ currency: "KWD", scale: 3, minor: -45678 })).toBe("KWD -45.678");
    expect(formatStatementMoney({ currency: "JPY", scale: 0, minor: 0 })).toBe("JPY 0");
  });
});
