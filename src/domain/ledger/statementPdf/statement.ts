import type { FinalizedSettlementDto, SettlementPreviewResponse } from "@/data/api/ledgerSettlementContracts";
import { balancesFromSettlementInputs } from "../settlement";
import type { Money } from "../types";

export type StatementScope = "FULL" | "SUMMARY" | "INDIVIDUAL";
export type StatementLanguage = "en" | "zh-Hans";
export type StatementReadScope = "GROUP" | "SUMMARY" | "SELF";
export type StatementSource =
  | { kind: "preview"; digest: string; asOf: string }
  | { kind: "final"; id: string; revision: number };
export type StatementSnapshot = SettlementPreviewResponse | FinalizedSettlementDto;
export type ExpenseDescription = { title: string; category: string; date: string };
export type StatementExpense = {
  description: ExpenseDescription | null;
  payer: string;
  participants: number;
  share: number;
  paid: number;
  original: Money | null;
  booked: Money | null;
  originalShare: Money | null;
  roundingMinor: number;
  rate: string | null;
};
export type StatementMember = {
  name: string;
  paid: number;
  owed: number;
  net: number;
  delta: number | null;
  expenses: StatementExpense[];
};
export type StatementTransfer = {
  from: string;
  to: string;
  amount: number;
  status: "SUGGESTED" | FinalizedSettlementDto["transfers"][number]["status"];
  confirmed: number;
  awaiting: number;
  remaining: number;
  available: number;
  payments: { status: string; paid: Money; date: string }[];
};
export type StatementPdf = {
  title: string;
  tripDates: string | null;
  scope: StatementScope;
  language: StatementLanguage;
  currency: string;
  scale: number;
  status: "PREVIEW" | FinalizedSettlementDto["status"];
  round: number | null;
  adjustment: boolean;
  snapshotAt: string;
  through: string;
  generatedAt: string;
  pending: boolean;
  total: number | null;
  expenseCount: number | null;
  excludedCount: number | null;
  members: StatementMember[];
  transfers: StatementTransfer[];
};

export const expenseRevisionKey = (id: string, revision: number) => `${id}:${revision}`;

export function statementScopes(access: StatementReadScope): StatementScope[] {
  return access === "GROUP" ? ["FULL", "SUMMARY", "INDIVIDUAL"]
    : access === "SUMMARY" ? ["SUMMARY", "INDIVIDUAL"]
    : ["INDIVIDUAL"];
}

function requireEvidence(condition: unknown): asserts condition {
  if (!condition) throw new Error("STATEMENT_INCOMPLETE");
}

function pdfBalances(snapshot: StatementSnapshot) {
  if ("state" in snapshot || snapshot.kind !== "ADJUSTMENT") return snapshot.balances;
  const deltas = snapshot.adjustmentDeltas;
  requireEvidence(deltas && new Set(deltas.map(row => row.memberId)).size === deltas.length);
  const balances = balancesFromSettlementInputs(snapshot.inputs, deltas, snapshot.settlementCurrency, snapshot.settlementScale);
  requireEvidence(deltas.length === balances.length);
  return balances;
}

export function statementMemberNames(snapshot: StatementSnapshot) {
  return uniqueStatementNames(pdfBalances(snapshot));
}

function uniqueStatementNames(balances: ReturnType<typeof pdfBalances>) {
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  const normalize = (name: string) => name.normalize("NFKC").toLocaleLowerCase("en-US");
  const members = balances.map(({ memberId, displayNameSnapshot }) => {
    requireEvidence(!ids.has(memberId) && displayNameSnapshot.trim());
    ids.add(memberId);
    const base = displayNameSnapshot.trim();
    const key = normalize(base);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { memberId, base, key };
  });
  const used = new Set(counts.keys());
  const suffixes = new Map<string, number>();
  return new Map(members.map(({ memberId, base, key }) => {
    if (counts.get(key) === 1) return [memberId, base];
    let suffix = suffixes.get(key) ?? 0;
    let label: string;
    do {
      suffix += 1;
      label = `${base} (${suffix})`;
    } while (used.has(normalize(label)));
    suffixes.set(key, suffix);
    used.add(normalize(label));
    return [memberId, label];
  }));
}

function add(a: number, b: number) {
  const sum = a + b;
  requireEvidence(Number.isSafeInteger(a) && Number.isSafeInteger(b) && Number.isSafeInteger(sum));
  return sum;
}

export function projectStatementPdf(options: {
  title: string;
  tripDates: string | null;
  snapshot: StatementSnapshot;
  snapshotAt: string;
  generatedAt: string;
  pending: boolean;
  access: StatementReadScope;
  actorMemberId: string;
  scope: StatementScope;
  memberId?: string;
  language: StatementLanguage;
  descriptions: ReadonlyMap<string, ExpenseDescription>;
}): StatementPdf {
  const { snapshot, scope, access, actorMemberId, descriptions } = options;
  const memberId = options.memberId ?? actorMemberId;
  if (!statementScopes(access).includes(scope) ||
      (scope === "INDIVIDUAL" && access !== "GROUP" && memberId !== actorMemberId))
    throw new Error("STATEMENT_FORBIDDEN");
  const preview = "state" in snapshot;
  if (preview) requireEvidence(snapshot.state === "PREVIEW_READY" && !snapshot.blockers.length);
  const status = preview ? "PREVIEW" : snapshot.status;
  const adjustment = !preview && snapshot.kind === "ADJUSTMENT";
  const balances = pdfBalances(snapshot);
  const names = uniqueStatementNames(balances);
  if (scope === "INDIVIDUAL" && !names.has(memberId)) throw new Error("STATEMENT_FORBIDDEN");
  const currency = snapshot.settlementCurrency;
  const scale = snapshot.settlementScale;
  const currencyMatches = (money: Money) => money.currency === currency && money.scale === scale &&
    Number.isSafeInteger(money.minor);
  const byMember = new Map<string, StatementMember>();
  for (const balance of balances) {
    const { memberId: id, paidMinor: paid, owedMinor: owed, netMinor: net } = balance;
    requireEvidence(balance.currency === currency && balance.scale === scale && add(paid, -owed) === net);
    const delta = adjustment ? snapshot.adjustmentDeltas?.find(row => row.memberId === id) : undefined;
    if (adjustment) requireEvidence(delta);
    if (delta) requireEvidence(currencyMatches({ minor: delta.deltaMinor, currency: delta.currency, scale: delta.scale }));
    byMember.set(id, { name: names.get(id)!, paid, owed, net, delta: delta?.deltaMinor ?? null, expenses: [] });
  }
  let total = 0;
  const seen = new Set<string>();
  const observed = new Map<string, { paid: number; owed: number }>();
  const descriptionOf = (input: StatementSnapshot["inputs"][number]) =>
    descriptions.get(expenseRevisionKey(input.expenseId, input.expenseRevision)) ?? null;
  const inputs = [...snapshot.inputs].sort((a, b) =>
    (descriptionOf(a)?.date ?? "\uffff").localeCompare(descriptionOf(b)?.date ?? "\uffff") ||
    a.expenseId.localeCompare(b.expenseId) || a.expenseRevision - b.expenseRevision);
  for (const input of inputs) {
    requireEvidence(!seen.has(input.expenseId) && currencyMatches(input.settlement));
    seen.add(input.expenseId);
    total = add(total, input.settlement.minor);
    const payerId = input.payer.memberId;
    const payer = names.get(payerId);
    requireEvidence(payer);
    const splits = new Map<string, StatementSnapshot["inputs"][number]["splits"][number]>();
    let splitSum = 0;
    for (const split of input.splits) {
      const id = split.member.memberId;
      requireEvidence(names.has(id) && !splits.has(id));
      splits.set(id, split);
      splitSum = add(splitSum, split.settlementMinor);
    }
    requireEvidence(splitSum === input.settlement.minor);
    for (const id of new Set([payerId, ...splits.keys()])) {
      const split = splits.get(id);
      const share = split?.settlementMinor ?? 0;
      const paid = id === payerId ? input.settlement.minor : 0;
      const previous = observed.get(id) ?? { paid: 0, owed: 0 };
      observed.set(id, { paid: add(previous.paid, paid), owed: add(previous.owed, share) });
      if (scope === "SUMMARY" || (scope === "INDIVIDUAL" && id !== memberId)) continue;
      const foreign = input.original.currency !== currency || input.original.scale !== scale;
      // Personal statements disclose the conversion total only to its payer.
      const showConversion = foreign && (scope === "FULL" || id === payerId);
      byMember.get(id)!.expenses.push({
        description: descriptionOf(input), payer, participants: splits.size, share, paid,
        original: showConversion ? { ...input.original } : null,
        booked: showConversion ? { ...input.settlement } : null,
        originalShare: foreign && split ? { ...input.original, minor: split.originalMinor } : null,
        roundingMinor: split?.roundingAdjustmentMinor ?? 0,
        rate: foreign ? input.valuation.decimalRate : null,
      });
    }
  }

  let collectiveNet = 0;
  for (const [id, member] of byMember) {
    const actual = observed.get(id);
    requireEvidence((actual?.paid ?? 0) === member.paid && (actual?.owed ?? 0) === member.owed);
    collectiveNet = add(collectiveNet, member.net);
  }
  requireEvidence(collectiveNet === 0);

  const transfers: StatementTransfer[] = [];
  const vector = new Map<string, number>();
  for (const transfer of snapshot.transfers) {
    const from = names.get(transfer.fromMemberId);
    const to = names.get(transfer.toMemberId);
    requireEvidence(from && to && transfer.fromMemberId !== transfer.toMemberId && currencyMatches(transfer.amount) && transfer.amount.minor > 0);
    vector.set(transfer.fromMemberId, add(vector.get(transfer.fromMemberId) ?? 0, -transfer.amount.minor));
    vector.set(transfer.toMemberId, add(vector.get(transfer.toMemberId) ?? 0, transfer.amount.minor));
    if (scope === "INDIVIDUAL" && memberId !== transfer.fromMemberId && memberId !== transfer.toMemberId) continue;
    if ("status" in transfer) {
      const { confirmedDischarge, awaitingAmount, confirmedRemaining, availableToReport } = transfer;
      requireEvidence([confirmedDischarge, awaitingAmount, confirmedRemaining, availableToReport].every(
        value => currencyMatches(value) && value.minor >= 0,
      ));
      requireEvidence(add(confirmedDischarge.minor, confirmedRemaining.minor) === transfer.amount.minor &&
        add(awaitingAmount.minor, availableToReport.minor) === confirmedRemaining.minor);
      requireEvidence(transfer.payments.every(payment => payment.syncStatus === "SYNCED" &&
        (payment.status !== "CONFIRMED" || payment.discharge !== null)));
      transfers.push({
        from, to, amount: transfer.amount.minor, status: transfer.status,
        confirmed: confirmedDischarge.minor, awaiting: awaitingAmount.minor, remaining: confirmedRemaining.minor,
        available: status === "SETTLED" || status === "SUPERSEDED" || transfer.status === "DISPUTED" ||
          transfer.status === "CANCELLED" || transfer.status === "SETTLED" ? 0 : availableToReport.minor,
        payments: scope === "SUMMARY" ? [] : transfer.payments.map(payment => ({
          status: payment.status, paid: { ...payment.payment }, date: payment.paidAt,
        })),
      });
    } else {
      transfers.push({ from, to, amount: transfer.amount.minor, status: "SUGGESTED",
        confirmed: 0, awaiting: 0, remaining: transfer.amount.minor, available: 0, payments: [] });
    }
  }
  for (const [id, member] of byMember)
    requireEvidence((vector.get(id) ?? 0) === (adjustment ? member.delta : member.net));
  return {
    title: options.title, tripDates: options.tripDates, scope, language: options.language,
    currency, scale, status, round: preview ? null : (snapshot.lineageSequence ?? 0) + 1,
    adjustment, snapshotAt: options.snapshotAt, through: snapshot.throughTimestamp,
    generatedAt: options.generatedAt, pending: options.pending,
    total: scope === "INDIVIDUAL" ? null : total,
    expenseCount: scope === "INDIVIDUAL" ? null : seen.size,
    excludedCount: scope === "INDIVIDUAL" || !preview ? null : snapshot.exclusions.length,
    members: scope === "INDIVIDUAL" ? [byMember.get(memberId)!] : [...byMember.values()],
    transfers,
  };
}
