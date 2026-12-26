import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureAsOf, fixtureId, syntheticStatementSources } from "../../../src/domain/ledger/statementPdf/__fixtures__/synthetic";
import { settlementPdfLayout } from "../../../src/domain/ledger/statementPdf/layout";
import { projectStatementPdf, type StatementLanguage, type StatementScope } from "../../../src/domain/ledger/statementPdf/statement";

const output = process.argv[2];
if (!output) throw new Error("Supply a destination directory for synthetic layouts.");
mkdirSync(output, { recursive: true });
const sample = syntheticStatementSources();
for (const scope of ["FULL", "SUMMARY", "INDIVIDUAL"] as StatementScope[]) {
  for (const language of ["en", "zh-Hans"] as StatementLanguage[]) {
    const report = projectStatementPdf({
      title: language === "en" ? "Mārahau Harbour · Synthetic trip" : "Mārahau 海湾 · 合成旅行",
      tripDates: "2026-12-01 – 2026-12-19",
      snapshot: scope === "SUMMARY" ? sample.finalized : sample.preview,
      snapshotAt: fixtureAsOf,
      generatedAt: "2026-12-20T03:25:10.501Z",
      descriptions: sample.descriptions,
      pending: false,
      actorMemberId: fixtureId(1),
      memberId: fixtureId(2),
      access: "GROUP",
      scope,
      language,
    });
    writeFileSync(join(output, `${scope.toLowerCase()}-${language}.json`), JSON.stringify(settlementPdfLayout(report)));
  }
}
