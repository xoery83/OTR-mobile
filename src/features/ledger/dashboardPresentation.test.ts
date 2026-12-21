import { describe, expect, it } from "vitest";

import {
  expenseAmountPresentation,
  isLedgerModeNavHidden,
  journeyLifecycleLabel,
  journeyPickerSections,
  settlementPositionLabel,
  shortMemberName,
  spendingMemberTabs,
  spendingMembers,
  spendingPercentage,
} from "./dashboardPresentation";

describe("Ledger dashboard presentation", () => {
  it("shows the compact header label only after the primary Ledger selector leaves", () => {
    expect(isLedgerModeNavHidden(55, 56)).toBe(false);
    expect(isLedgerModeNavHidden(56, 56)).toBe(true);
    expect(isLedgerModeNavHidden(100, 0)).toBe(false);
  });

  it("orders members by attributed spending and shortens long names", () => {
    const members = [
      { id: "a", label: "Alexandra Wellington" },
      { id: "b", label: "Bo Chen" },
      { id: "c", label: "Casey Lee" },
    ];
    const spending = [
      { key: "b", totalMinor: 800 },
      { key: "a", totalMinor: 1200 },
    ] as Parameters<typeof spendingMembers>[1];
    expect(spendingMembers(members, spending).map((item) => item.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(shortMemberName(members[0].label)).toBe("Alexandra");
  });

  it("shows full names for ambiguous spending tabs while preserving order and member IDs", () => {
    const members = [
      { id: "fern", label: "P26 Fern" },
      { id: "atlas", label: "p26 Atlas" },
      { id: "group-named", label: "Group Captain" },
      { id: "bo", label: "Bo Chen" },
    ];
    const spending = [
      { key: "fern", totalMinor: 143 },
      { key: "atlas", totalMinor: 144 },
      { key: "group-named", totalMinor: 142 },
    ] as Parameters<typeof spendingMemberTabs>[1];

    expect(spendingMemberTabs(members, spending, "Group", "Traveller")).toEqual([
      { id: "", label: "Group", visibleLabel: "Group", expanded: false },
      { id: "atlas", label: "p26 Atlas", visibleLabel: "p26 Atlas", expanded: true },
      { id: "fern", label: "P26 Fern", visibleLabel: "P26 Fern", expanded: true },
      { id: "group-named", label: "Group Captain", visibleLabel: "Group Captain", expanded: true },
      { id: "bo", label: "Bo Chen", visibleLabel: "Bo", expanded: false },
    ]);
  });

  it("keeps localized labels for unnamed members when their fallback collides", () => {
    const members = [
      { id: "blank", label: "" },
      { id: "space", label: "   " },
      { id: "named", label: "旅行成员 甲" },
    ];

    expect(spendingMemberTabs(members, [], "团队", "旅行成员")).toEqual([
      { id: "", label: "团队", visibleLabel: "团队", expanded: false },
      { id: "blank", label: "旅行成员", visibleLabel: "旅行成员", expanded: true },
      { id: "space", label: "旅行成员", visibleLabel: "旅行成员", expanded: true },
      { id: "named", label: "旅行成员 甲", visibleLabel: "旅行成员 甲", expanded: true },
    ]);
  });

  it("only labels lifecycle when Journey dates make it unambiguous", () => {
    expect(
      journeyLifecycleLabel(
        { startDate: "2026-09-01", endDate: "2026-09-30" },
        "2026-09-14",
      ),
    ).toBe("Active");
    expect(
      journeyLifecycleLabel({ startDate: "2026-10-01", endDate: null }, "2026-09-14"),
    ).toBe("Upcoming");
    expect(
      journeyLifecycleLabel({ startDate: null, endDate: "2026-08-31" }, "2026-09-14"),
    ).toBe("Past");
    expect(
      journeyLifecycleLabel({ startDate: "2026-01-01", endDate: null }, "2026-09-14"),
    ).toBeNull();
  });

  it("groups selectable Journeys and hides development records by default", () => {
    const journey = {
      endDate: "2026-09-30",
      hasActor: true,
      journeyId: "active",
      memberCount: 8,
      settlementCurrency: "NZD",
      settlementScale: 2,
      startDate: "2026-09-01",
      title: "Iceland",
    };
    expect(
      journeyPickerSections(
        [
          journey,
          {
            ...journey,
            journeyId: "upcoming",
            startDate: "2026-10-01",
            endDate: "2026-10-20",
            title: "Japan",
          },
          {
            ...journey,
            journeyId: "past",
            startDate: "2026-07-01",
            endDate: "2026-07-20",
            title: "France",
          },
          { ...journey, journeyId: "test", title: "Stage 9 Acceptance" },
          { ...journey, journeyId: "broken", hasActor: false, title: "Broken" },
        ],
        "2026-09-16",
        "active",
      ).map((section) => [section.title, section.data.map((item) => item.journeyId)]),
    ).toEqual([
      ["Active", ["active"]],
      ["Upcoming", ["upcoming"]],
      ["Past", ["past"]],
    ]);
    expect(
      journeyPickerSections(
        [{ ...journey, journeyId: "test", title: "Stage 9 Acceptance" }],
        "2026-09-16",
        null,
        "",
        true,
      )[0].data[0].journeyId,
    ).toBe("test");
  });

  it("orders Active, Upcoming, and Past Journeys canonically", () => {
    const journey = {
      hasActor: true,
      memberCount: 2,
      settlementCurrency: "NZD",
      settlementScale: 2,
    };
    const sections = journeyPickerSections(
      [
        {
          ...journey,
          journeyId: "active-later",
          title: "Active Later",
          startDate: "2026-09-10",
          endDate: "2026-09-30",
        },
        {
          ...journey,
          journeyId: "active-selected",
          title: "Active Selected",
          startDate: "2026-09-01",
          endDate: "2026-09-28",
        },
        {
          ...journey,
          journeyId: "upcoming-later",
          title: "Upcoming Later",
          startDate: "2026-11-01",
          endDate: "2026-11-10",
        },
        {
          ...journey,
          journeyId: "upcoming-sooner",
          title: "Upcoming Sooner",
          startDate: "2026-10-01",
          endDate: "2026-10-10",
        },
        {
          ...journey,
          journeyId: "past-older",
          title: "Past Older",
          startDate: "2026-07-01",
          endDate: "2026-07-10",
        },
        {
          ...journey,
          journeyId: "past-newer",
          title: "Past Newer",
          startDate: "2026-08-01",
          endDate: "2026-08-10",
        },
      ],
      "2026-09-25",
      "active-selected",
    );

    expect(
      sections.map((section) => [
        section.title,
        section.data.map((item) => item.journeyId),
      ]),
    ).toEqual([
      ["Active", ["active-selected", "active-later"]],
      ["Upcoming", ["upcoming-sooner", "upcoming-later"]],
      ["Past", ["past-newer", "past-older"]],
    ]);
  });

  it("keeps eligible undated and partial-date Journeys selectable and searchable", () => {
    const journey = {
      journeyId: "undated",
      title: "Nelson",
      hasActor: true,
      memberCount: 1,
      settlementCurrency: "NZD",
      settlementScale: 2,
      startDate: null,
      endDate: null,
    };
    const journeys = [
      journey,
      { ...journey, journeyId: "partial", title: "Auckland", startDate: "2026-09-01" },
      { ...journey, journeyId: "other-account", title: "Nelson", hasActor: false },
    ];
    expect(journeyPickerSections(journeys, "2026-09-16", null)).toMatchObject([
      {
        title: "Undated",
        data: [
          { journeyId: "partial", status: "UNDATED" },
          { journeyId: "undated", status: "UNDATED" },
        ],
      },
    ]);
    expect(journeyPickerSections(journeys, "2026-09-16", "undated", "Nelson")[0].data)
      .toMatchObject([{ journeyId: "undated" }]);
  });

  it("uses the signed settlement position without implying a new calculation", () => {
    expect(settlementPositionLabel(-1)).toBe("You owe");
    expect(settlementPositionLabel(1)).toBe("You are owed");
    expect(settlementPositionLabel(0)).toBe("All settled");
  });

  it("keeps category percentages bounded and handles an empty total", () => {
    expect(spendingPercentage(32, 100)).toBe(32);
    expect(spendingPercentage(120, 100)).toBe(100);
    expect(spendingPercentage(-1, 100)).toBe(0);
    expect(spendingPercentage(1, 0)).toBe(0);
  });

  it("presents default-currency shares without repeating the paid currency", () => {
    const foreignSplit = {
      componentMinor: 2840,
      originalCurrency: "EUR",
      originalComponentMinor: 770,
      originalMinor: 2310,
      originalScale: 2,
      participantCount: 3,
      settlementCurrency: "NZD",
      settlementMinor: 8520,
      settlementParticipation: "INCLUDED" as const,
      settlementScale: 2,
    };
    expect(expenseAmountPresentation(foreignSplit, "MINE")).toEqual({
      primary: "NZ$28.40",
      total: "Total NZ$85.20",
      original: "€7.70",
      splitLabel: "Split",
    });
    expect(expenseAmountPresentation(foreignSplit, "GROUP")).toEqual({
      primary: "NZ$85.20",
      total: null,
      original: "€23.10",
      splitLabel: "Split",
    });
    expect(
      expenseAmountPresentation(
        { ...foreignSplit, settlementParticipation: "EXCLUDED" },
        "MINE",
      ).splitLabel,
    ).toBeNull();
    expect(
      expenseAmountPresentation(
        {
          ...foreignSplit,
          componentMinor: 8520,
          originalCurrency: "NZD",
          originalMinor: 8520,
          participantCount: 1,
        },
        "MINE",
      ),
    ).toEqual({
      primary: "NZ$85.20",
      total: null,
      original: null,
      splitLabel: null,
    });
  });
});
