// Standalone, opt-in simulator QA bundle. The product router does not import this entry.
import { registerRootComponent } from "expo";
import * as SQLite from "expo-sqlite";
import { useEffect, useState } from "react";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StyleSheet } from "react-native";
import { getAccountGeneration } from "../../../src/data/auth/accountGeneration";
import { runMigrations, type MigrationDatabase } from "../../../src/data/db/migrationRunner";
import { applyFinalizedSettlement } from "../../../src/data/repositories/ledgerSettlementRepository";
import { createLedgerStatementPdfRepository } from "../../../src/data/repositories/ledgerStatementPdfRepository";
import { syntheticStatementSources, fixtureId, fixtureAsOf } from "../../../src/domain/ledger/statementPdf/__fixtures__/synthetic";
import { expenseRevisionKey, type StatementSource } from "../../../src/domain/ledger/statementPdf/statement";
import { SettlementPdfSheet } from "../../../src/features/ledger/SettlementPdfAction";
import { getSettlementPdfNative } from "../../../src/native/settlementPdf";
import { UiButton, UiText } from "../../../src/ui/controls";

async function prepare() {
  const { finalized, preview, descriptions } = syntheticStatementSources();
  // Keep the QA data entirely in this separately installed simulator app.
  const db = await SQLite.openDatabaseAsync("settlement-pdf-only-qa.db");
  await runMigrations(db as unknown as MigrationDatabase);
  const accountId = fixtureId(999);
  const tripId = finalized.journeyId;
  const token = { accountId, tripId, generation: getAccountGeneration() };
  await db.runAsync(
    `INSERT OR REPLACE INTO ledger_journeys
      (journey_id, settlement_currency, settlement_scale, valuation_policy, updated_at, title, start_date, end_date)
      VALUES (?, 'NZD', 2, 'REFERENCE_RATE', ?, 'Mārahau Harbour · Synthetic trip', '2026-12-01', '2026-12-19')`,
    tripId, fixtureAsOf,
  );
  for (const member of finalized.balances) await db.runAsync(
    `INSERT OR REPLACE INTO ledger_members (id, journey_id, display_name, status, updated_at) VALUES (?, ?, ?, ?, ?)`,
    member.memberId, tripId, member.displayNameSnapshot, member.memberId === fixtureId(1) ? "linked" : "unlinked", fixtureAsOf,
  );
  const capabilities = { canRead: true, canCreateExpense: false, canEditOwnExpense: false,
    canCorrectAnyExpense: false, canSuggestCorrection: false, canResolveOwnExpenseConflict: false };
  await db.runAsync(`INSERT OR REPLACE INTO ledger_actor_context
    (user_id, journey_id, role, capabilities_json, updated_at, member_id) VALUES (?, ?, 'traveler', ?, ?, ?)`,
    accountId, tripId, JSON.stringify(capabilities), fixtureAsOf, fixtureId(1),
  );
  await db.runAsync(`INSERT OR REPLACE INTO ledger_sync_cursors (user_id, journey_id, cursor, server_time, updated_at)
    VALUES (?, ?, 'fixture-cursor', ?, ?)`, accountId, tripId, fixtureAsOf, fixtureAsOf);
  for (const input of preview.inputs) {
    const description = descriptions.get(expenseRevisionKey(input.expenseId, input.expenseRevision))!;
    await db.runAsync(
      `INSERT OR REPLACE INTO ledger_expenses
       (id,server_id,journey_id,payer_member_id,title,category,occurred_at,economic_date,
        original_amount_minor,original_currency,original_scale,business_status,revision,
        server_revision,sync_status,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'ACCEPTED',?,?,'SYNCED',?,?)`,
      input.expenseId, input.expenseId, tripId, input.payer.memberId, description.title,
      description.category, description.date + "T12:00:00.000Z", description.date,
      input.original.minor, input.original.currency, input.original.scale,
      input.expenseRevision, input.expenseRevision, fixtureAsOf, fixtureAsOf,
    );
  }
  if (!(await db.getFirstAsync("SELECT id FROM ledger_settlements WHERE id=?", finalized.id))) {
    await db.withExclusiveTransactionAsync(tx => applyFinalizedSettlement(tx, finalized));
  }
  const repository = createLedgerStatementPdfRepository(db, {
    assertCurrent: async context => {
      if (context.accountId !== accountId || context.tripId !== tripId ||
          context.generation !== getAccountGeneration()) throw new Error("Synthetic account no longer active");
    },
    readPreview: () => preview,
  });
  async function source(kind: StatementSource["kind"]) {
    const source: StatementSource = kind === "preview"
      ? { kind, digest: preview.inputDigest, asOf: preview.sourceAsOf }
      : { kind, id: finalized.id, revision: finalized.revision };
    const options = await repository.choices(token, source);
    return { source, prepared: { key: kind, options, context: token, repository } };
  }
  return source;
}

function SimulatorEntry() {
  const [fixture, setFixture] = useState<Awaited<ReturnType<typeof prepare>> | null>(null);
  const [selected, setSelected] = useState<Awaited<ReturnType<NonNullable<typeof fixture>>> | null>(null);
  const [error, setError] = useState("");
  const bridge = getSettlementPdfNative();
  useEffect(() => { void prepare().then(result => setFixture(() => result)).catch(reason => setError(String(reason))); }, []);
  function open(kind: StatementSource["kind"]) {
    void fixture?.(kind).then(setSelected).catch(reason => setError(String(reason)));
  }
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.screen}>
        <UiText>Isolated synthetic Settlement PDF QA</UiText>
        {error ? <UiText>{error}</UiText> : null}
        {!bridge ? <UiText>Native PDF module unavailable</UiText> : null}
        <UiButton label="Open preview export" onPress={() => open("preview")} disabled={!fixture || !bridge} />
        <UiButton label="Open finalized export" onPress={() => open("final")} disabled={!fixture || !bridge} />
        {selected && bridge ? <SettlementPdfSheet {...selected} bridge={bridge} onClose={() => setSelected(null)} /> : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, padding: 24, gap: 18 } });
registerRootComponent(SimulatorEntry);
