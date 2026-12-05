import { expect, it } from "vitest";
import { rankTripHomeWidgets, reconcileTripHomeWidgets, type TripHomeWidgetSignal } from "./tripHomeWidgetOrder";

const minute = 60_000;
const now = 100 * minute;
const widget = (id: string, ...signals: TripHomeWidgetSignal[]) => ({ id, signals });
const preparation = widget("preparation");
const today = widget("todays-journey");
const snapshot = widget("journey-snapshot");
const expenses = widget("ledger-finance");
const imports = widget("imports");
const members = widget("members");

it("filters and orders all six widgets by native trip lifecycle", () => {
  const all = [expenses, members, today, snapshot, imports, preparation];
  expect(rankTripHomeWidgets("Upcoming", all, now)).toEqual([preparation, members, imports, expenses]);
  expect(rankTripHomeWidgets("Undated", all, now)).toEqual([preparation, members, imports, expenses]);
  expect(rankTripHomeWidgets("Active", all, now)).toEqual([today, imports, expenses, members]);
  expect(rankTripHomeWidgets("Past", all, now)).toEqual([snapshot, expenses, imports, members]);
  expect(rankTripHomeWidgets("Past", [members, snapshot, expenses], now)).toEqual([snapshot, expenses, members]);
});

it("prefers actionable Import and Members events in order of actual occurrence", () => {
  const importing = widget("imports", { priority: 0, at: now - 5 * minute });
  const requested = widget("members", { priority: 0, at: now - minute });
  expect(rankTripHomeWidgets("Active", [today, importing, requested, expenses], now))
    .toEqual([requested, importing, today, expenses]);
  const unknownTime = widget("members", { priority: 0, at: null });
  expect(rankTripHomeWidgets("Active", [today, importing, unknownTime, expenses], now))
    .toEqual([importing, unknownTime, today, expenses]);
});

it("expires recent activity at its real 10 or 30 minute boundary", () => {
  const submitted = widget("imports", { priority: 1, at: now - 10 * minute, expiresAt: now });
  const addedPerson = widget("members", { priority: 1, at: now - 29 * minute, expiresAt: now + minute });
  expect(rankTripHomeWidgets("Active", [today, submitted, expenses, addedPerson], now - 1))
    .toEqual([submitted, addedPerson, today, expenses]);
  expect(rankTripHomeWidgets("Active", [today, submitted, expenses, addedPerson], now))
    .toEqual([addedPerson, today, submitted, expenses]);
  expect(rankTripHomeWidgets("Active", [today, submitted, expenses, addedPerson], now + minute))
    .toEqual([today, submitted, expenses, addedPerson]);
});

it("only gives a Past settlement precedence for an actionable signal from Ledger", () => {
  expect(rankTripHomeWidgets("Past", [snapshot, expenses, imports], now)).toEqual([snapshot, expenses, imports]);
  const confirm = widget("ledger-finance", { priority: 0, at: now - minute });
  expect(rankTripHomeWidgets("Past", [snapshot, confirm, imports], now)).toEqual([confirm, snapshot, imports]);
});

it("keeps a manual selection on a changing ranked list until it ceases to qualify", () => {
  const existing = ["preparation", "members", "ledger-finance"];
  expect(reconcileTripHomeWidgets(existing, "members", ["imports", "preparation", "members", "ledger-finance"]))
    .toEqual({ order: [...existing, "imports"], selected: "members" });
  expect(reconcileTripHomeWidgets(existing, "members", ["imports", "preparation", "ledger-finance"]))
    .toEqual({ order: ["preparation", "ledger-finance", "imports"], selected: "ledger-finance" });
});
