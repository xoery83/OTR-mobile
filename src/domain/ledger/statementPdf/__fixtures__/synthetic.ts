import type { SettlementPreviewResponse, FinalizedSettlementDto } from "@/data/api/ledgerSettlementContracts";
import { buildSettlementPreview, type SettlementExpenseCandidate } from "../../settlement";
import type { Money } from "../../types";
import { expenseRevisionKey, type ExpenseDescription } from "../statement";

export const fixtureAsOf = "2026-12-20T03:15:00.000Z";
const syntheticNames = ["Aroha", "Chloé", "李安", "Morgan", "Riley", "Tama", "赵岚"];
const places = [
  ["hotel", "Mārahau lodge & gear store <reservation>"],
  ["food", "Harbour café · dinner"],
  ["transport", "Water taxi to Rotoiti"],
  ["groceries", "山屋补给 & shared supplies"],
  ["activity", "Lake walk · track permit"],
] as const;

export function fixtureId(index: number) {
  return `fedc0000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

const money = (minor: number): Money => ({ minor, currency: "NZD", scale: 2 });

export function syntheticStatementSources(memberCount = 7, expenseCount = 36) {
  const members = Array.from({ length: memberCount }, (_, i) => ({
    memberId: fixtureId(i + 1),
    displayNameSnapshot: syntheticNames[i] ?? `Synthetic traveller ${i + 1}`,
  }));
  const descriptions = new Map<string, ExpenseDescription>();
  const expenses: SettlementExpenseCandidate[] = Array.from({ length: expenseCount }, (_, i) => {
    const id = fixtureId(100 + i);
    const occurredAt = new Date(Date.UTC(2026, 10, 22 + i % 24, 12)).toISOString();
    const [category, title] = places[i % places.length];
    descriptions.set(expenseRevisionKey(id, 3), { title: `${title} · ${i + 1}`, category, date: occurredAt.slice(0, 10) });
    const total = 12201 + ((i * 1247) % 37350);
    const payer = members[i % Math.min(3, memberCount)];
    const participants = members.filter((_, memberIndex) => memberCount === 1 || (memberIndex + i) % 5 !== 0);
    if (!participants.length) participants.push(members[0]);
    const base = Math.floor(total / participants.length);
    const rem = total % participants.length;
    const foreign = i === 1;
    const original = foreign ? { minor: total, currency: "JPY", scale: 0 } : money(total);
    const settlement = money(total);
    return {
      id, revision: 3, occurredAt, businessStatus: "ACCEPTED", settlementParticipation: "INCLUDED",
      hasOpenConflict: false, payerMemberId: payer.memberId, original, participants,
      splits: participants.map(({ memberId }, order) => ({
        memberId, method: "EQUAL_PERSON", weightUnits: null, percentageUnits: null,
        originalMinor: base + (order < rem ? 1 : 0), settlementMinor: base + (order < rem ? 1 : 0),
        roundingAdjustmentMinor: 0,
      })),
      valuation: { id: fixtureId(i + 500), policy: foreign ? "MANUAL_AGREED" : "SAME_CURRENCY",
        original, settlement, reason: null, rateSnapshotId: null, paymentRecordId: null,
        decimalRate: foreign ? "0.01" : null },
    };
  });
  const preview: SettlementPreviewResponse = {
    ...buildSettlementPreview({
      journeyId: fixtureId(900), throughTimestamp: fixtureAsOf, settlementCurrency: "NZD",
      settlementScale: 2, settingsRevision: 1, members, expenses,
    }),
    inputDigest: "a".repeat(64), sourceAsOf: fixtureAsOf, sourceFingerprint: "b".repeat(64),
    sourceFingerprintPolicy: "SETTLEMENT_SOURCE_V1", confirmedSettlement: null, confirmationDiff: [],
  };
  const finalized: FinalizedSettlementDto = {
    id: fixtureId(901), journeyId: preview.journeyId, throughTimestamp: preview.throughTimestamp,
    settlementCurrency: preview.settlementCurrency, settlementScale: preview.settlementScale,
    algorithmVersion: preview.algorithmVersion, inputDigest: preview.inputDigest, settingsRevision: 1,
    revision: 2, finalizedAt: fixtureAsOf, finalizedBy: fixtureId(999),
    status: "PARTIALLY_PAID", kind: "ROOT", lineageSequence: 0, adjustmentState: "CURRENT",
    inputs: preview.inputs, balances: preview.balances, auditEvents: [],
    transfers: preview.transfers.map((transfer, index) => {
      const minor = transfer.amount.minor;
      const confirmed = index === 0 ? Math.floor(minor / 3) : 0;
      const awaiting = index === 0 || index === 1 ? Math.floor(minor / 4) : 0;
      const transferId = fixtureId(600 + index);
      type Payment = FinalizedSettlementDto["transfers"][number]["payments"][number];
      const payment = (value: number, status: Payment["status"], offset: number): Payment => ({
        id: fixtureId(1100 + index * 5 + offset), transferId, status,
        payment: money(value), assertedDischarge: money(value), repaymentValuation: null, feeTreatment: null,
        reportedByUserId: fixtureId(999), reportedByMemberId: transfer.fromMemberId,
        reportingAuthority: "PAYER", reportingReason: null, notes: "PRIVATE payment note",
        paidAt: fixtureAsOf, createdAt: fixtureAsOf, supersedesPaymentId: null, evidenceAssetId: null,
        revision: 1, syncStatus: "SYNCED",
        discharge: status === "CONFIRMED" ? {
          id: fixtureId(1500 + index), amount: money(value), confirmationAuthority: "RECIPIENT",
          confirmedByUserId: fixtureId(998), confirmedByMemberId: transfer.toMemberId, reason: null, confirmedAt: fixtureAsOf,
        } : null,
      });
      return {
        ...transfer, id: transferId, revision: 1,
        payments: [
          ...(confirmed ? [payment(confirmed, "CONFIRMED", 1)] : []),
          ...(awaiting ? [payment(awaiting, "AWAITING_CONFIRMATION", 2)] : []),
        ],
        status: awaiting ? "AWAITING_CONFIRMATION" : confirmed ? "PARTIALLY_PAID" : "OPEN",
        confirmedDischarge: money(confirmed), awaitingAmount: money(awaiting),
        confirmedRemaining: money(minor - confirmed), availableToReport: money(minor - confirmed - awaiting),
      };
    }),
  };
  return { finalized, preview, descriptions, members, expenses };
}
