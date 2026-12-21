import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { MAX_EXPENSE_ATTACHMENTS } from "@/domain/ledger/attachments";
import type {
  ExpenseSettlementParticipation,
  ExpenseSplitMethod,
} from "@/domain/ledger/types";
import {
  suggestedManualExpenseDate,
  initialExpenseDraftDate,
  initialExpenseDraftTitle,
  applyExpenseSharing,
  compactExpenseDate,
  exactSharingAllocation,
  expenseDraftAttachmentLabel,
  expenseEntryMembers,
  expenseSettlementLabel,
  expenseSharingMemberLabel,
  expenseSharingSummary,
  householdSharingAllocation,
  percentageSharingAllocation,
  GROUP_SETTLEMENT_EXPLANATION,
  remainingExpenseAttachmentCapacity,
} from "./expenseEntryPresentation";

const members = [
  { id: "me", displayName: "Synthetic Owner", householdId: null, shareUnits: null },
  { id: "a", displayName: "Alex", householdId: null, shareUnits: null },
  { id: "b", displayName: "Bo", householdId: null, shareUnits: null },
];
const base = {
  payerId: "me",
  participantIds: ["me"],
  splitMode: "EQUAL_PERSON" as const,
  settlementParticipation: "INCLUDED" as const,
};

describe("New Expense compact presentation", () => {
  it("previews the same integer percentage shares that the Ledger stores", () => {
    const result = percentageSharingAllocation(6000, members, { me: "50", a: "30", b: "20" });
    expect(result).toMatchObject({ assignedUnits: 1_000_000, valid: true });
    expect(result.splits.map(({ originalMinor, percentageUnits, method }) =>
      [originalMinor, percentageUnits, method],
    )).toEqual([
      [3000, 500_000, "PERCENTAGE"],
      [1800, 300_000, "PERCENTAGE"],
      [1200, 200_000, "PERCENTAGE"],
    ]);
    expect(percentageSharingAllocation(100, members, {
      me: "33.3333", a: "33.3334", b: "33.3333",
    }).splits.map(({ originalMinor }) => originalMinor)).toEqual([33, 34, 33]);
  });

  it("requires positive percentages totaling exactly 100 for selected participants", () => {
    expect(percentageSharingAllocation(6000, members, { me: "50", a: "30", b: "19.9999" }))
      .toEqual({ assignedUnits: 999_999, valid: false, splits: [] });
    expect(percentageSharingAllocation(6000, members, { me: "50", a: "50", b: "0" }))
      .toEqual({ assignedUnits: 1_000_000, valid: false, splits: [] });
    expect(percentageSharingAllocation(6000, members, { me: "50", a: "50", b: "0.00001" }).valid)
      .toBe(false);
    expect(percentageSharingAllocation(null, members.slice(0, 2), { me: "60", a: "40", b: "20" }))
      .toEqual({ assignedUnits: 1_000_000, valid: true, splits: [] });
  });

  it("previews configured household shares and preserves the historical split when settings disappear", () => {
    const household = [
      { ...members[0], householdId: "family", shareUnits: 1000 },
      { ...members[1], householdId: "family", shareUnits: 500 },
    ];
    const accepted = householdSharingAllocation(6000, household);
    expect(accepted).toMatchObject({ configured: true, valid: true });
    expect(accepted.splits.map(({ originalMinor, method, weightUnits }) => [originalMinor, method, weightUnits]))
      .toEqual([[4000, "HOUSEHOLD_SHARES", 1000], [2000, "HOUSEHOLD_SHARES", 500]]);
    expect(householdSharingAllocation(6000, members.slice(0, 2), accepted.splits))
      .toEqual({ configured: false, valid: true, splits: accepted.splits });
    expect(householdSharingAllocation(6000, members.slice(1), accepted.splits))
      .toEqual({ configured: false, valid: false, splits: [] });
  });
  it("uses direct native toolbar actions with the existing save and cancel gates", () => {
    const source = readFileSync(
      new URL("./LedgerExpenseEntryScreen.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toMatch(
      /<Stack.Toolbar placement="left">\s*<Stack.Toolbar.Button\s+accessibilityLabel=\{t\("ui.cancel"\)\}\s+disabled=\{saving \|\| selectingReceipt\}\s+onPress=\{close\}/,
    );
    expect(source).toMatch(
      /<Stack.Toolbar placement="right">\s*<Stack.Toolbar.Button\s+accessibilityLabel=\{saving \? t\("ui.saving"\) : t\("ui.save"\)\}\s+disabled=\{!draft.title.trim\(\) \|\| !draft.date \|\| !effectiveSplits \|\| saving\}\s+onPress=\{\(\) => void save\(\)\}/,
    );
    expect(source).not.toContain("function HeaderAction(");
    expect(source).not.toContain("headerLeft:");
    expect(source).not.toContain("headerRight:");
    expect(source).toContain("gestureEnabled: false");
    expect(source).toContain(
      'headerTitle: receiptSourceInvocation ? "" : existing ? t("ui.editExpense") : t("ui.newExpense")',
    );
    expect(source.match(/hidden=\{Boolean\(receiptSourceInvocation\)\}/g)).toHaveLength(2);
    expect(source).toContain("headerBackVisible: receiptSourceInvocation ? false : undefined");
    expect(source).not.toContain("<Stack.Header hidden");
  });

  it("returns a saved Trip quick-add expense to its existing Home", () => {
    const source = readFileSync(new URL("./LedgerExpenseEntryScreen.tsx", import.meta.url), "utf8");
    expect(source).toMatch(
      /reportLocalOutcome\(saved\.journeyId, saveGeneration, saved\.id\);\s*if \(navigation\.isFocused\(\)\) \{\s*if \(hasTripQuickAddParent\(navigation\.getState\(\), saved\.journeyId\)\) router\.back\(\);\s*else\s*router\.replace\(\{\s*pathname: "\/trip-home"/,
    );
  });

  it("keeps the entry error below the save toolbar and outside the form scroll", () => {
    const source = readFileSync(new URL("./LedgerExpenseEntryScreen.tsx", import.meta.url), "utf8");
    expect(source).toMatch(
      /<Stack\.Toolbar placement="right">[\s\S]*?<\/Stack\.Toolbar>\s*\{error \? \(\s*<UiText\s+accessibilityRole="alert"\s+accessibilityLiveRegion="polite"[\s\S]*?>\s*\{systemMessage\(error\)\}\s*<\/UiText>\s*\) : null\}\s*<ScrollView/,
    );
  });

  it("uses local compact dates without changing the stored key", () => {
    expect(compactExpenseDate("2026-09-28", new Date(2026, 0, 1))).not.toContain("2026");
    expect(compactExpenseDate("2025-09-28", new Date(2026, 0, 1))).toContain("2025");
    expect(compactExpenseDate("2026-09-28", new Date(2026, 0, 1))).not.toBe("2026-09-28");
  });

  it("shows You and only applicable sharing details", () => {
    expect(expenseSharingSummary(base, members, "me")).toEqual(["Just you"]);
    expect(
      expenseSharingSummary({ ...base, participantIds: ["me", "a"] }, members, "me"),
    ).toEqual(["You paid · 2 people", "Split equally"]);
    expect(
      expenseSharingSummary(
        {
          ...base,
          participantIds: ["me", "a", "b"],
          splitMode: "EXACT",
          settlementParticipation: "EXCLUDED",
        },
        members,
        "me",
      ),
    ).toEqual(["You paid · 3 people", "Exact split"]);
    expect(
      expenseSharingSummary(
        { ...base, payerId: "a", participantIds: ["me"] },
        members,
        "me",
      ),
    ).toEqual(["Alex paid · You"]);
    expect(
      expenseSharingSummary(
        { ...base, payerId: "a", participantIds: ["a", "b"] },
        members,
        "me",
      ),
    ).toEqual(["Alex paid · 2 people", "Split equally"]);
    expect(expenseSettlementLabel(base)).toBeNull();
    expect(expenseSettlementLabel({ ...base, participantIds: ["me", "a"] })).toBe(
      "Included in settlement",
    );
    expect(
      expenseSettlementLabel({
        ...base,
        participantIds: ["me", "a"],
        settlementParticipation: "EXCLUDED",
      }),
    ).toBe("Excluded from settlement");
    expect(GROUP_SETTLEMENT_EXPLANATION).toMatch(/who owes whom/);
  });

  it("shows the localized fallback for an unnamed payer and participant", () => {
    const unnamed = { ...members[1], displayName: "" };
    const whitespace = { ...members[2], displayName: "  " };
    const scopedMembers = [members[0], unnamed, whitespace];
    expect(expenseSharingSummary(
      { ...base, payerId: unnamed.id, participantIds: [whitespace.id] },
      scopedMembers,
      "me",
    )).toEqual(["Traveller paid · Traveller"]);
    expect(unnamed.displayName).toBe("");
    expect(whitespace.displayName).toBe("  ");
  });

  it("keeps exact historical names and hides internal member IDs in expense labels", () => {
    const payerId = "90702d16-ebe1-4174-8a0c-4010e51c56cd";
    const placeholder = { ...members[1], id: payerId, displayName: payerId.toUpperCase() };
    const expense = { ...base, payerId, participantIds: ["me", payerId] };
    expect(expenseSharingSummary(expense, [members[0], placeholder], "me"))
      .toEqual(["Traveller paid · 2 people", "Split equally"]);
    const roster = new Map([[payerId, "Current name"]]);
    expect(expenseSharingSummary(expense, [members[0], placeholder], "me", roster))
      .toEqual(["Current name paid · 2 people", "Split equally"]);
    expect(expenseSharingMemberLabel(payerId, "me", "Historical name", roster.get(payerId)))
      .toBe("Historical name");
    expect(expenseSharingMemberLabel(payerId, "me", "", payerId)).toBe("Traveller");
    expect(expenseSharingMemberLabel(payerId, payerId, payerId)).toBe("You");
  });

  it("applies staged Sharing only on Done and preserves unrelated Expense fields", () => {
    const draft = {
      ...base,
      splitMode: base.splitMode as ExpenseSplitMethod,
      settlementParticipation:
        base.settlementParticipation as ExpenseSettlementParticipation,
      exact: {},
      percentages: {},
      amount: "234.50",
      title: "Lunch",
    };
    const staged = {
      ...draft,
      payerId: "a",
      participantIds: ["me", "a"],
      splitMode: "EXACT" as const,
      exact: { me: "100", a: "134.50" },
      settlementParticipation: "EXCLUDED" as const,
    };
    expect(draft.payerId).toBe("me"); // Cancel leaves the original draft untouched.
    const applied = applyExpenseSharing(draft, staged);
    expect(applied).toMatchObject({
      payerId: "a",
      participantIds: ["me", "a"],
      splitMode: "EXACT",
      settlementParticipation: "EXCLUDED",
      amount: "234.50",
      title: "Lunch",
    });
    expect(expenseSharingSummary(applied, members, "me")).toEqual([
      "Alex paid · 2 people",
      "Exact split",
    ]);
  });

  it("shows exact total, assigned and remaining with the accepted allocation gate", () => {
    expect(
      exactSharingAllocation(23_400, 2, ["me", "a"], { me: "120", a: "114" }),
    ).toEqual({ assignedMinor: 23_400, remainingMinor: 0, valid: true });
    expect(
      exactSharingAllocation(23_400, 2, ["me", "a"], { me: "120", a: "50" }),
    ).toEqual({ assignedMinor: 17_000, remainingMinor: 6_400, valid: false });
    expect(
      exactSharingAllocation(23_400, 2, ["me", "a"], { me: "120", a: "200" }),
    ).toEqual({ assignedMinor: 32_000, remainingMinor: -8_600, valid: false });
    expect(exactSharingAllocation(null, 2, ["me", "a"], {})).toEqual({
      assignedMinor: 0,
      remainingMinor: null,
      valid: false,
    });
    expect(
      exactSharingAllocation(234, 0, ["me", "a"], { me: "100", a: "134" }).valid,
    ).toBe(true);
  });

  it("uses filename, receipt fallback, PDF type and local image thumbnail", () => {
    const image = {
      mimeType: "image/jpeg" as const,
      originalFilename: "Tokyo lunch.jpg",
      localUri: "file:///draft/one.jpg",
    };
    expect(expenseDraftAttachmentLabel(image, 1)).toEqual({
      title: "Tokyo lunch.jpg",
      type: "JPEG",
      thumbnailUri: image.localUri,
    });
    expect(
      expenseDraftAttachmentLabel({ ...image, originalFilename: "IMG_1234.HEIC" }, 2),
    ).toMatchObject({ title: "Receipt 2", thumbnailUri: image.localUri });
    expect(
      expenseDraftAttachmentLabel(
        {
          mimeType: "application/pdf",
          originalFilename: "Hotel invoice.pdf",
          localUri: "file:///draft/file.pdf",
        },
        3,
      ),
    ).toEqual({ title: "Hotel invoice.pdf", type: "PDF", thumbnailUri: null });
    for (const count of [1, 2, 3]) {
      const rows = Array.from({ length: count }, (_, index) =>
        expenseDraftAttachmentLabel(
          { ...image, originalFilename: "IMG_1234.HEIC" },
          index + 1,
        ),
      );
      expect(rows.map((row) => row.title)).toEqual(
        Array.from({ length: count }, (_, index) => `Receipt ${index + 1}`),
      );
    }
    expect(MAX_EXPENSE_ATTACHMENTS).toBe(3);
    expect(
      [0, 1, 2, 3].map((count) => remainingExpenseAttachmentCapacity(count)),
    ).toEqual([3, 2, 1, 0]);
    expect(remainingExpenseAttachmentCapacity(1, 1)).toBe(1);
  });

  it("keeps the compact controls connected to existing entry flows", () => {
    const source = readFileSync(
      new URL("./LedgerExpenseEntryScreen.tsx", import.meta.url),
      "utf8",
    );
    expect(source).not.toContain("More Details");
    expect(source).toMatch(/!receiptSourcePending.current && !addingReceiptRef.current;\s*return openExpenseField\(\{ \.\.\.choice, isCurrent \}\)/);
    expect(source).toMatch(/const chooseReceipt = \(scan = false, addPart = false\) => \{\s*if \(receiptSourcePending.current\) return;/);
    expect(source).toMatch(
      /label=\{t\("ui.category"\)\}[\s\S]*?setCategorySheet\(true\)/,
    );
    expect(source).toMatch(/label=\{t\("ui.date"\)\}[\s\S]*?setDatePicker\(true\)/);
    const sharing = readFileSync(new URL("./ExpenseSharingSheet.tsx", import.meta.url), "utf8");
    expect(source).toContain('kind: "sharing"');
    expect(source).toContain("setSharingInputs(inputs)");
    expect(source).toContain("applyExpenseSharing(current, { ...current, ...staged })");
    expect(sharing).toContain("setSharingDraft({ ...sharingEdit, payerId: member.id })");
    expect(sharing).toContain("setSharingDraft({ ...sharingEdit, participantIds: ids })");
    expect(sharing).toContain("setSharingDraft({ ...sharingEdit, splitMode: mode })");
    expect(sharing).toContain("settlementParticipation: value");
    expect(sharing).toContain("disabled: invalid");
    expect(sharing).toContain("if (!invalid && !exitPending) onApply(sharingEdit)");
    expect(source).toContain("onPress={() => chooseReceipt(false)}");
    expect(source).toContain('accessibilityLabel={t("ui.addAttachment")}');
    expect(source).toContain("!receiptCapacityFull && !params.correctionRootId ? (");
    expect(source).toContain("discardExpenseReceiptDraft(receiptDraft)");
    expect(source).toContain("previewReceiptDraftPdf(receiptDraft.localUri)");
    expect(source).toContain("setPreviewDraft(receiptDraft)");
    expect(source).toContain("<ExpenseAttachmentRow");
    expect(source).toContain("<ExpenseAttachmentViewer");
    expect(source).toContain("setExistingReceipts(value.receipts)");
    expect(source).toContain("setRemovedReceiptIds");
    expect(source).toContain("saveExpenseEditWithReceiptDrafts(");
    expect(source).not.toContain("importReceiptAsset(");
    const detail = readFileSync(
      new URL("./LedgerExpenseDetailScreen.tsx", import.meta.url),
      "utf8",
    );
    expect(detail).toContain('<Stack.Toolbar placement="right">');
    expect(detail).toContain("hidden={!canEdit}");
    expect(detail).toContain("canManageLedgerExpense(actor, nextExpense.creatorMemberId, settlement)");
    expect(source).toContain("canManageLedgerExpense(access, existing.creatorMemberId, false)");
    expect(detail).toContain("<LedgerExpenseDetailBody key={JSON.stringify([id, generation])}");
    expect(detail).toMatch(/<ExpenseFxDetails\s+key=\{expense.id\}\s+expense=\{expense\}\s+generation=\{generation\}/);
    expect(detail).toContain("setSharingExpanded");
    expect(detail).toMatch(
      /!isDeleted\s*&&\s*shouldShowGroupSettlement\([\s\S]*?\?\s*\(\s*<ExpenseSettlementTag value=\{expense.settlementParticipation\}/,
    );
    expect(detail).toContain('const isDeleted = expense.status === "DELETED" || Boolean(expense.deletedAt);');
    expect(detail).not.toContain("deleteExpenseAttachment(");
    expect(detail).not.toContain("PAYER EVIDENCE");
    expect(detail).not.toContain("confirmParticipation");
    expect(source).toContain("setReceiptDrafts([...receiptDrafts, ...transferred])");
    expect(source).toContain("onPress={() => setNotesExpanded(true)}");
    expect(source).toContain("value={draft.notes}");
    expect(source).toContain("onPress={() => void save()}");
    expect(source).toContain("discardPendingScan();");
    expect(source).toContain('animationType="none"');
    expect(source).toContain("opacity: dateBackdropOpacity");
    expect(source).toContain("translateY: dateSheetOffset");
    expect(source).toContain("allowsMultipleSelection: true");
    expect(source).toContain("multiple: true");
    expect(source).toContain("selectionLimit: remaining");
    expect(source).toContain("selectExpenseReceiptDraftBatch(");
    const receiptSources = readFileSync(
      new URL("./ReceiptScanSourceFields.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("<ReceiptScanSourceFields");
    expect(receiptSources).toContain('t("ui.scanOneReceiptOrAddMultiplePartsOfALong")');
    expect(receiptSources).toContain('["camera", "ui.camera", "extra.copy0"]');
    expect(receiptSources).toContain('["photo", "ui.photoLibrary", "extra.copy1"]');
    expect(receiptSources).toContain('["file", "ui.files", "extra.copy2"]');
    expect(source).toContain('...(scan ? [] : ["application/pdf"])');
    expect(source).toContain("scanOcrQueue.current.push(next.id)");
    expect(source).toContain("void attach(source, true, true, canLaunch)");
    expect(source).toContain("chooseReceipt(true, true)");
    expect(source).not.toContain("scrollToEnd");
    expect(source).not.toContain("KeyboardAvoidingView");
    expect(source).toContain("setPreviewDraft(next)");
    expect(sharing).toContain("rightDisabled={invalid}");
    expect(sharing).toContain("styles.chipList");
    const attachmentSection = source.slice(
      source.indexOf("Attachments{selectedReceiptCount"),
      source.indexOf("<Text style={styles.rowLabel}>Notes</Text>"),
    );
    expect(attachmentSection).not.toContain("· Preview");
    expect(attachmentSection).not.toContain("ocrSession.start(receiptDraft)");
    expect(attachmentSection).not.toContain("sizeBytes");
    expect(attachmentSection).not.toContain(
      "Maximum {MAX_EXPENSE_ATTACHMENTS} attachments selected",
    );
  });
});

it("weak Day date initializes only an eligible new manual draft and never receipt/edit/source contexts", () => {
  expect(suggestedManualExpenseDate("2027-01-02", true)).toBe("2027-01-02");
  expect(suggestedManualExpenseDate("2027-01-02", false)).toBeNull();
  expect(suggestedManualExpenseDate("2026-02-30", true)).toBeNull();
  expect(suggestedManualExpenseDate("unknown", true)).toBeNull();
  expect(suggestedManualExpenseDate(["2027-01-02"], true)).toBeNull();
});

it("the real draft date initializer preserves edits and receipt/source dates before a weak suggestion", () => {
  const fallback = "2026-10-14",
    weak = "2027-01-02";
  expect(initialExpenseDraftDate(undefined, undefined, weak, true, fallback)).toBe(weak);
  expect(initialExpenseDraftDate("2026-06-01", undefined, weak, false, fallback)).toBe(
    "2026-06-01",
  );
  expect(initialExpenseDraftDate(null, undefined, weak, false, fallback)).toBe("");
  expect(
    initialExpenseDraftDate(undefined, "2026-05-03T09:00:00Z", weak, false, fallback),
  ).toBe("2026-05-03");
  expect(initialExpenseDraftDate(undefined, undefined, weak, false, fallback)).toBe(
    fallback,
  );
  expect(initialExpenseDraftDate(undefined, undefined, "unknown", true, fallback)).toBe(
    fallback,
  );
});

it("prefills the Item name only for a new manual Expense without replacing existing or source titles", () => {
  expect(initialExpenseDraftTitle(undefined, undefined, "  Garden walk  ", true)).toBe(
    "Garden walk",
  );
  expect(initialExpenseDraftTitle("Existing", undefined, "Garden walk", true)).toBe(
    "Existing",
  );
  expect(initialExpenseDraftTitle(undefined, "Receipt title", "Garden walk", true)).toBe(
    "Receipt title",
  );
  expect(initialExpenseDraftTitle(undefined, undefined, "Garden walk", false)).toBe("");
  expect(initialExpenseDraftTitle(undefined, undefined, ["wrong"], true)).toBe("");
});


it("keeps retired People only where an existing expense already references them", () => {
  const active = { id: "active", status: "unlinked" };
  const payer = { id: "payer", status: "removed" };
  const participant = { id: "participant", status: "removed" };
  const unrelated = { id: "unrelated", status: "removed" };
  const roster = [active, payer, participant, unrelated];
  expect(expenseEntryMembers(roster)).toEqual([active]);
  const existing = {
    payerMemberId: payer.id, participants: [{ memberId: participant.id }],
  };
  expect(expenseEntryMembers(roster, existing)).toEqual([active, payer, participant]);
  expect(expenseEntryMembers(roster, existing, "payer")).toEqual([active, payer]);
  expect(expenseEntryMembers(roster, existing, "participant")).toEqual([active, participant]);
});
