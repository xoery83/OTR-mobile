import type { Money } from "../types";
import type { StatementPdf, StatementTransfer } from "./statement";

const en = {
  PREVIEW: "Settlement preview · for review",
  FINALIZED: "Finalized settlement",
  PARTIALLY_PAID: "Partially paid",
  SETTLED: "Settled",
  SUPERSEDED: "Superseded · historical",
  SUGGESTED: "Suggested transfer",
  OPEN: "Open",
  AWAITING_CONFIRMATION: "Awaiting confirmation",
  PENDING_CONFIRMATION: "Awaiting confirmation",
  CONFIRMED: "Confirmed",
  DISPUTED: "Disputed",
  CANCELLED: "Cancelled",
  REJECTED: "Rejected",
  CORRECTED: "Corrected",
  total: "Settlement expenses",
  members: "Members",
  expenses: "Expenses",
  transferTotal: "Transfer total",
  transferSection: "Transfers",
  directory: "Member statements",
  overview: "Member balances",
  paid: "Paid for group",
  paidShort: "Paid",
  owed: "Share",
  receive: "To receive",
  pay: "To pay",
  originalReceive: "Original receivable",
  originalPay: "Original payable",
  expectedReceive: "Expected to receive",
  expectedPay: "Expected to pay",
  balanced: "Balanced",
  original: "Original obligation",
  confirmed: "Confirmed",
  awaiting: "Awaiting confirmation",
  remaining: "Confirmed remaining",
  available: "Available to report",
  categoryTotals: "Category totals",
  expenseDetails: "Expense details",
  columns: "Expense · Share / Paid",
  noExpenses: "No included expenses.",
  noTransfers: "No transfers in this statement.",
  missing: "Historical expense details unavailable",
  uncategorized: "Unspecified category",
  round: "Round",
  adjustment: "Adjustment round",
  adjustmentNote: "Expense and balance figures are the revised snapshot. Transfers shown belong to this round only.",
  adjustmentDelta: "Change in this round",
  cutoff: "Ledger cutoff",
  snapshot: "Snapshot",
  generated: "Created",
  cached: "Saved ledger snapshot. Later changes may be absent.",
  pending: "Pending edits are excluded from this saved snapshot.",
  converted: "Original → booked",
  rate: "Booked rate",
  originalShare: "Original share",
  rounding: "Included rounding",
  currency: "Amounts are shown in",
  basis: "Inclusion and rounding follow the recorded Settlement snapshot. Transfers are separate from spending.",
  excluded: "Excluded records",
  historic: "Historical obligations only. Do not use these as payment instructions.",
  previewNote: "Do not pay from a preview. Confirm the latest amounts in Trip.XO.",
  confirmationNote: "Amounts awaiting confirmation are not confirmed payments. Check current status in Trip.XO before paying.",
  continued: "Continued",
  back: "Back to contents",
  backPersonal: "Back to statement",
  payer: "Paid by",
  split: "Participants",
  emptyMember: "No member balances in this snapshot.",
  payment: "Payment",
  unknownStatus: "Recorded",
};
const zh: Record<keyof typeof en, string> = {
  PREVIEW: "结算预览 · 仅供核对",
  FINALIZED: "正式结算",
  PARTIALLY_PAID: "部分已付",
  SETTLED: "已结清",
  SUPERSEDED: "历史失效",
  SUGGESTED: "转账建议",
  OPEN: "待付款",
  AWAITING_CONFIRMATION: "待确认",
  PENDING_CONFIRMATION: "待确认",
  CONFIRMED: "已确认",
  DISPUTED: "有争议",
  CANCELLED: "已取消",
  REJECTED: "已拒绝",
  CORRECTED: "已更正",
  total: "结算消费",
  members: "人数",
  expenses: "笔数",
  transferTotal: "转账总额",
  transferSection: "转账",
  directory: "成员账单",
  overview: "成员余额",
  paid: "代付",
  paidShort: "代付",
  owed: "应摊",
  receive: "应收",
  pay: "应付",
  originalReceive: "原应收",
  originalPay: "原应付",
  expectedReceive: "预计应收",
  expectedPay: "预计应付",
  balanced: "已平衡",
  original: "原转账金额",
  confirmed: "已确认",
  awaiting: "待确认",
  remaining: "确认后剩余",
  available: "可继续申报",
  categoryTotals: "分类汇总",
  expenseDetails: "账单明细",
  columns: "费用 · 应摊 / 代付",
  noExpenses: "本次没有纳入结算的费用。",
  noTransfers: "这份账单没有转账。",
  missing: "该版本的历史费用描述不可用",
  uncategorized: "未指定分类",
  round: "轮次",
  adjustment: "调整轮次",
  adjustmentNote: "消费与余额按修订后的快照列示。转账仅属于本轮调整。",
  adjustmentDelta: "本轮变动",
  cutoff: "账本截止",
  snapshot: "快照",
  generated: "生成",
  cached: "基于设备保存的账本快照，之后的变化可能尚未纳入。",
  pending: "待同步的本地修改未纳入此快照。",
  converted: "原币 → 入账",
  rate: "入账汇率",
  originalShare: "原币应摊",
  rounding: "已计入的尾差",
  currency: "金额币种",
  basis: "费用纳入和尾差采用已记录的结算快照。转账与消费分开列示。",
  excluded: "未纳入记录",
  historic: "仅显示历史义务，请勿据此付款。",
  previewNote: "请勿按预览付款，请在 Trip.XO 核对最新的正式金额。",
  confirmationNote: "待确认金额尚未完成付款确认。付款前请在 Trip.XO 核对最新状态。",
  continued: "续",
  back: "返回目录",
  backPersonal: "返回账单首页",
  payer: "付款人",
  split: "分摊人数",
  emptyMember: "本快照没有可列示的成员余额。",
  payment: "付款记录",
  unknownStatus: "已记录",
};

const knownCategories: Record<string, [string, string]> = {
  flight: ["Flight", "航班"], hotel: ["Accommodation", "住宿"], car: ["Car rental", "租车"],
  fuel: ["Fuel", "燃油"], food: ["Dining", "餐饮"], ticket: ["Tickets", "票券"],
  shopping: ["Shopping", "购物"], transport: ["Transport", "交通"],
  insurance: ["Insurance", "保险"], groceries: ["Groceries", "食品杂货"],
  activity: ["Activities", "活动"], other: ["Other", "其他"],
};

type Row = { style: "hero" | "row" | "heading" | "note" | "directory"; title: string; details?: string[]; amounts?: string[]; target?: number };
type Layout = {
  title: string;
  status: string;
  snapshot: string;
  generated: string;
  returnLabel: string;
  continued: string;
  currency: string;
  sections: { title: string; columns?: string; rows: Row[] }[];
};

export function formatStatementMoney({ minor, scale, currency }: Money) {
  const digits = String(Math.abs(minor)).padStart(scale + 1, "0");
  const integer = (scale ? digits.slice(0, -scale) : digits).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency} ${minor < 0 ? "-" : ""}${integer}${scale ? "." + digits.slice(-scale) : ""}`;
}

const when = (value: string) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 16).replace("T", " ") + " UTC" : value;
};

export function settlementPdfLayout(statement: StatementPdf): Layout {
  const words = statement.language === "en" ? en : zh;
  const amount = (minor: number) => formatStatementMoney({ minor, currency: statement.currency, scale: statement.scale });
  // Every page identifies the ledger currency. Use the unbroken exact
  // numeric portion in rows, reserving ISO codes for heroes and conversions.
  const figure = (minor: number) => amount(minor).slice(statement.currency.length + 1);
  const category = (value?: string) => value
    ? knownCategories[value.toLowerCase()]?.[statement.language === "en" ? 0 : 1] ?? value
    : words.uncategorized;
  const status = (value: string) => words[value as keyof typeof words] ?? words.unknownStatus;
  const direction = (net: number) => net === 0 ? words.balanced
    : statement.status === "PREVIEW"
      ? net > 0 ? words.expectedReceive : words.expectedPay
      : net > 0 ? words.originalReceive : words.originalPay;
  const snapshotText = `${words.snapshot}  ${when(statement.snapshotAt)}`;
  const ledgerNote: Row = {
    style: "note", title: words.cached,
    details: [
      `${words.cutoff}  ${when(statement.through)}`,
      `${words.currency} ${statement.currency}. ${words.basis}`,
      ...(statement.pending ? [words.pending] : []),
      ...(statement.adjustment ? [words.adjustmentNote] : []),
      ...(statement.status === "PREVIEW" ? [words.previewNote] : []),
      ...(statement.status === "SUPERSEDED" ? [words.historic] : []),
    ],
  };
  const sections: Layout["sections"] = [];
  const transferRows = (transfers: StatementTransfer[]): Row[] => {
    const grouped = new Map<string, StatementTransfer[]>();
    for (const transfer of transfers) grouped.set(transfer.from, [...(grouped.get(transfer.from) ?? []), transfer]);
    return [...grouped.values()].flatMap(group => group.map(transfer => ({
      style: "row", title: `${transfer.from} → ${transfer.to}`,
      amounts: [figure(transfer.amount)],
      details: [
        status(transfer.status),
        ...(statement.status === "PREVIEW" ? [] : [words.original]),
        ...(transfer.status === "SUGGESTED" ? [] : [
          `${words.confirmed} ${figure(transfer.confirmed)} · ${words.awaiting} ${figure(transfer.awaiting)}`,
          `${words.remaining} ${figure(transfer.remaining)}`,
          ...(transfer.available > 0 ? [`${words.available} ${figure(transfer.available)}`] : []),
          ...transfer.payments.map(payment =>
            `${words.payment} · ${status(payment.status)} · ${formatStatementMoney(payment.paid)} · ${when(payment.date)}`),
        ]),
      ],
    })));
  };

  if (statement.scope !== "INDIVIDUAL") {
    const hasTransfers = statement.transfers.length > 0 && statement.members.length > 1;
    const firstMemberSection = hasTransfers ? 2 : 1;
    const groupRows: Row[] = [{
      style: "hero", title: words.total, amounts: [amount(statement.total ?? 0)],
      details: [
        `${words.members} ${statement.members.length} · ${words.expenses} ${statement.expenseCount ?? 0}`,
        ...(hasTransfers ? [`${words.transferTotal} ${amount(statement.transfers.reduce((total, row) => total + row.amount, 0))}`] : []),
      ],
    }];
    groupRows.push({ style: "heading", title: statement.scope === "FULL" ? words.directory : words.overview });
    for (const [index, member] of statement.members.entries()) {
      groupRows.push({
        style: "directory", title: member.name,
        amounts: [member.net
          ? `${member.net > 0
              ? statement.status === "PREVIEW" ? words.receive : words.originalReceive
              : statement.status === "PREVIEW" ? words.pay : words.originalPay} ${figure(Math.abs(member.net))}`
          : words.balanced],
        details: [`${words.paidShort} ${figure(member.paid)} · ${words.owed} ${figure(member.owed)}`],
        ...(statement.scope === "FULL" ? { target: firstMemberSection + index } : {}),
      });
    }
    if (hasTransfers) groupRows.push({ style: "row", title: words.transferSection, target: 1 });
    if (!statement.members.length) groupRows.push({ style: "note", title: words.emptyMember });
    if (statement.expenseCount === 0) groupRows.push({ style: "note", title: words.noExpenses });
    if (statement.excludedCount) groupRows.push({ style: "note", title: `${words.excluded} ${statement.excludedCount}` });
    if (!hasTransfers) groupRows.push(ledgerNote);
    sections.push({ title: statement.title, rows: groupRows });
    if (hasTransfers) sections.push({
      title: words.transferSection,
      rows: [
        ...transferRows(statement.transfers),
        ...(statement.status !== "PREVIEW" && statement.status !== "SUPERSEDED" && statement.status !== "SETTLED"
          ? [{ style: "note" as const, title: words.confirmationNote }] : []),
        ledgerNote,
      ],
    });
  }
  if (statement.scope !== "SUMMARY") for (const member of statement.members) {
    const rows: Row[] = [{
      style: "hero", title: direction(member.net), amounts: [amount(Math.abs(member.net))],
      details: [
        `${words.paid} ${figure(member.paid)} · ${words.owed} ${figure(member.owed)}`,
        ...(member.delta !== null ? [`${words.adjustmentDelta} ${figure(member.delta)}`] : []),
      ],
    }];
    if (statement.scope === "INDIVIDUAL") {
      rows.unshift({ style: "note", title: statement.title,
        details: statement.tripDates ? [statement.tripDates] : [] });
    }
    const transfers = statement.transfers.filter(row => row.from === member.name || row.to === member.name);
    if (transfers.length) {
      rows.push({ style: "heading", title: words.transferSection }, ...transferRows(transfers));
      if (statement.status === "SUPERSEDED") rows.push({ style: "note", title: words.historic });
    }
    const categories = new Map<string, { share: number; paid: number }>();
    for (const expense of member.expenses) {
      const key = category(expense.description?.category);
      const old = categories.get(key) ?? { share: 0, paid: 0 };
      categories.set(key, { paid: old.paid + expense.paid, share: old.share + expense.share });
    }
    if (categories.size) {
      rows.push({ style: "heading", title: words.categoryTotals });
      for (const [label, values] of categories) rows.push({
        style: "row", title: label, amounts: [`${words.owed} ${figure(values.share)}`, `${words.paidShort} ${figure(values.paid)}`],
      });
    }
    rows.push({ style: "heading", title: words.expenseDetails });
    if (!member.expenses.length) rows.push({ style: "note", title: words.noExpenses });
    for (const expense of member.expenses) {
      const description = expense.description;
      rows.push({
        style: "row", title: description?.title || words.missing,
        details: [
          [description?.date, category(description?.category), `${words.payer} ${expense.payer}`, `${words.split} ${expense.participants}`]
            .filter(Boolean).join(" · "),
          ...(expense.original && expense.booked
            ? [`${words.converted} ${formatStatementMoney(expense.original)} → ${formatStatementMoney(expense.booked)}`]
            : []),
          ...(expense.originalShare ? [`${words.originalShare} ${formatStatementMoney(expense.originalShare)}`] : []),
          ...(expense.rate ? [`${words.rate} ${expense.rate}`] : []),
          ...(expense.roundingMinor ? [`${words.rounding} ${figure(expense.roundingMinor)}`] : []),
        ],
        amounts: [`${words.owed} ${figure(expense.share)}`, ...(expense.paid === 0 ? [] : [`${words.paidShort} ${figure(expense.paid)}`])],
      });
    }
    if (statement.scope === "INDIVIDUAL") rows.push(ledgerNote);
    sections.push({ title: member.name, columns: words.columns, rows });
  }
  return {
    title: statement.title,
    status: `${words[statement.status]}${statement.round === null ? "" : ` · ${words[statement.adjustment ? "adjustment" : "round"]} ${statement.round}`}`,
    snapshot: snapshotText,
    generated: `${words.generated}  ${when(statement.generatedAt)}`,
    returnLabel: statement.scope === "INDIVIDUAL" ? words.backPersonal : words.back,
    continued: words.continued,
    currency: statement.currency,
    sections,
  };
}

export function statementPdfFilename(statement: StatementPdf) {
  const words = statement.language === "en" ? en : zh;
  const scope = statement.scope === "INDIVIDUAL" ? statement.members[0]?.name ?? words.overview :
    statement.scope === "FULL" ? words.directory : words.overview;
  const safe = (value: string, length: number) =>
    Array.from(value.normalize("NFC").replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_").replace(/^[.\s]+|[.\s]+$/g, ""))
      .slice(0, length).join("") || "Trip";
  const date = new Date(statement.generatedAt).toISOString().replace(/[-:.]/g, "");
  return `${safe(statement.title, 24)}_${safe(scope, 16)}_${safe(words[statement.status], 12)}_${date}.pdf`;
}
