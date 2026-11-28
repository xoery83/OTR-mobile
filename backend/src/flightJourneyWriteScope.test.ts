import { expect, it, vi } from "vitest";
import { canWriteFlightJourney, readFlightJourneyWriteScope } from "./tripSustainedGate";

const accountId = "10000000-0000-4000-8000-000000000001";
const tripId = "10000000-0000-4000-8000-000000000002";
const other = "10000000-0000-4000-8000-000000000003";
it.each([
  undefined,
  "{}",
  "not json",
  JSON.stringify({ accountId, tripId, closesAt: "not a date" }),
  JSON.stringify({ accountId, tripId, closesAt: Number.MAX_SAFE_INTEGER + 1 }),
])("keeps a missing or invalid write scope closed: %s", (raw) => {
  expect(readFlightJourneyWriteScope(raw)).toBeUndefined();
  expect(canWriteFlightJourney({ flightJourney: true }, accountId, tripId)).toBe(false);
});

it("binds writes to the trusted account/Trip and current admission time", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const scope = readFlightJourneyWriteScope(
      JSON.stringify({ accountId, tripId, closesAt: 1001 }),
    );
    expect(scope).toEqual({ accountId, tripId, closesAt: 1001 });
    const mode = { flightJourney: true as const, flightJourneyWriteScope: scope };
    expect(canWriteFlightJourney(mode, accountId, tripId)).toBe(true);
    expect(canWriteFlightJourney(mode, other, tripId)).toBe(false);
    expect(canWriteFlightJourney(mode, accountId, other)).toBe(false);
    expect(
      canWriteFlightJourney({ ...mode, flightJourney: undefined }, accountId, tripId),
    ).toBe(false);
    clock.mockReturnValue(1001);
    expect(canWriteFlightJourney(mode, accountId, tripId)).toBe(false);
  } finally {
    clock.mockRestore();
  }
});
