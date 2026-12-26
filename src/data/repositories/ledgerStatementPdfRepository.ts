import type * as SQLite from "expo-sqlite";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { SettlementPreviewResponse } from "@/data/api/ledgerSettlementContracts";
import { ledgerCapabilitySchema } from "@/data/api/ledgerReadContracts";
import {
  expenseRevisionKey,
  projectStatementPdf,
  statementMemberNames,
  type ExpenseDescription,
  type StatementLanguage,
  type StatementScope,
  type StatementSource,
} from "@/domain/ledger/statementPdf/statement";
import { readSettlement, type LedgerSettlementDatabase } from "./ledgerSettlementRepository";
import { hasNoCoreRevocation } from "./ledgerTripCacheScope";

type Database = LedgerSettlementDatabase & Pick<SQLite.SQLiteDatabase, "withExclusiveTransactionAsync">;

export function createLedgerStatementPdfRepository(database: Database, dependencies: {
  assertCurrent(context: AccountRequestContext): Promise<void>;
  readPreview(context: AccountRequestContext, memberId: string): SettlementPreviewResponse | null;
  isReadDenied?(journeyId: string): boolean;
}) {
  async function read<T>(
    context: AccountRequestContext,
    source: StatementSource,
    useSnapshot: (facts: Awaited<ReturnType<typeof load>>) => Promise<T> | T,
  ) {
    await dependencies.assertCurrent(context);
    if (dependencies.isReadDenied?.(context.tripId)) throw new Error("STATEMENT_FORBIDDEN");
    let result: { value: T } | undefined;
    await database.withExclusiveTransactionAsync(async (transaction) => {
      const facts = await load(transaction, context, source);
      result = { value: await useSnapshot(facts) };
    });
    await dependencies.assertCurrent(context);
    if (dependencies.isReadDenied?.(context.tripId) || !result) throw new Error("STATEMENT_FORBIDDEN");
    return result.value;
  }

  async function load(db: LedgerSettlementDatabase, context: AccountRequestContext, source: StatementSource) {
    const row = await db.getFirstAsync<{
      memberId: string;
      capabilities: string;
      title: string | null;
      start: string | null;
      end: string | null;
      asOf: string;
    }>(
      `SELECT actor.member_id AS memberId, actor.capabilities_json AS capabilities,
              journey.title, journey.start_date AS start, journey.end_date AS end, c.server_time AS asOf
       FROM ledger_actor_context actor
       JOIN ledger_journeys journey ON journey.journey_id=actor.journey_id
       JOIN ledger_members member ON member.journey_id=actor.journey_id AND member.id=actor.member_id AND member.status='linked'
       JOIN ledger_sync_cursors c ON c.journey_id=actor.journey_id AND c.user_id=actor.user_id
       WHERE actor.user_id=? AND actor.journey_id=? AND c.cursor IS NOT NULL
         AND ${hasNoCoreRevocation("actor.user_id", "actor.journey_id")}`,
      context.accountId, context.tripId,
    );
    // The current Native bootstrap publishes a single full Ledger read capability.
    // A role, cached row alone or an export parameter is never a grant.
    if (!row || !row.memberId || !Number.isFinite(Date.parse(row.asOf)) ||
        !ledgerCapabilitySchema.safeParse(JSON.parse(row.capabilities)).data?.canRead)
      throw new Error("STATEMENT_FORBIDDEN");

    if (source.kind === "preview") {
      const snapshot = dependencies.readPreview(context, row.memberId);
      if (!snapshot || snapshot.journeyId !== context.tripId || snapshot.state !== "PREVIEW_READY" ||
          snapshot.inputDigest !== source.digest || snapshot.sourceAsOf !== source.asOf)
        throw new Error("STATEMENT_SYNC_REQUIRED");
      return { row, snapshot, snapshotAt: snapshot.sourceAsOf, db };
    }

    const version = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM ledger_settlements WHERE journey_id=? AND id=? AND revision=?",
      context.tripId, source.id, source.revision,
    );
    if (!version) throw new Error("STATEMENT_SYNC_REQUIRED");
    return { row, snapshot: await readSettlement(db, version.id, { officialStatement: true }), snapshotAt: row.asOf, db };
  }

  return {
    choices(context: AccountRequestContext, source: StatementSource) {
      return read(context, source, ({ row, snapshot, snapshotAt }) => ({
        title: row.title ?? "",
        snapshotAt,
        status: "state" in snapshot ? "PREVIEW" as const : snapshot.status,
        actorMemberId: row.memberId,
        members: [...statementMemberNames(snapshot)].map(([id, name]) => ({ id, name })),
      }));
    },
    statement(context: AccountRequestContext, request: {
      source: StatementSource;
      scope: StatementScope;
      memberId?: string;
      language: StatementLanguage;
      generatedAt: string;
    }) {
      return read(context, request.source, async ({ row, snapshot, snapshotAt, db }) => {
        const descriptions = new Map<string, ExpenseDescription>();
        if (request.scope !== "SUMMARY") {
          const candidates = await db.getAllAsync<ExpenseDescription & { id: string; serverId: string; revision: number }>(
            `SELECT id, server_id AS serverId, server_revision AS revision, title, category,
                    COALESCE(economic_date, substr(occurred_at, 1, 10)) AS date
             FROM ledger_expenses WHERE journey_id=? AND sync_status='SYNCED'
               AND revision=server_revision AND deleted_at IS NULL
               AND (local_owner_user_id IS NULL OR local_owner_user_id=?)`,
            context.tripId, context.accountId,
          );
          for (const { id, serverId, revision, title, category, date } of candidates) {
            const description = { title, category, date };
            descriptions.set(expenseRevisionKey(id, revision), description);
            if (serverId) descriptions.set(expenseRevisionKey(serverId, revision), description);
          }
        }
        const operations = await db.getFirstAsync<{ found: number }>(
          `SELECT 1 AS found FROM sync_operations WHERE trip_id=? AND owner_user_id=?
           AND entity_type IN ('ledger_expense', 'ledger_payment_record', 'ledger_correction',
             'ledger_settlement_payment', 'ledger_settlement_adjustment')
           AND status IN ('PENDING', 'PROCESSING', 'RETRYABLE', 'DEPENDENCY_BLOCKED') LIMIT 1`,
          context.tripId, context.accountId,
        );
        return projectStatementPdf({
          ...request, snapshot, snapshotAt, descriptions,
          access: "GROUP", actorMemberId: row.memberId, title: row.title ?? "",
          tripDates: row.start && row.end ? `${row.start} – ${row.end}` : null,
          pending: Boolean(operations?.found),
        });
      });
    },
  };
}
