import { expect, it } from "vitest";
import { allowedPaths } from "../frozen-workbench/scripts/import-workbench/llm-first";
import { universalV3FieldKind, universalV3FieldPrompt, validateUniversalV3Field } from "./universalV3FieldContract";

it("gives every registered P1–P6 field the same explicit contract in validation and prompt", () => {
  for (const [key, paths] of Object.entries(allowedPaths)) {
    const family = key as keyof typeof allowedPaths;
    for (const path of paths) {
      expect(universalV3FieldKind(family, path)).toBeDefined();
      expect(universalV3FieldPrompt).toContain(`${path}=${universalV3FieldKind(family, path)}`);
    }
  }
});

it.each([
  ["P1", "activity.date", "2026-12-03", true],
  ["P1", "activity.date", "12月3日", false],
  ["P1", "activity.time", "16:00", true],
  ["P1", "activity.time", "下午4点", false],
  ["P1", "activity.category", "APPOINTMENT", true],
  ["P1", "activity.category", "appointment", false],
  ["P2", "flight_number", "NZ123", true],
  ["P2", "flight_number", "NZ 123", false],
  ["P2", "origin.airport_code", "AKL", true],
  ["P2", "origin.airport_code", "Auckland", false],
  ["P3", "check_in.date", "2026-12-31", true],
  ["P3", "check_out.date", "2027-01-02", true],
  ["P3", "check_out.date", "2027-02-29", false],
  ["P4", "pickup.time", "07:15", true],
  ["P4", "return.time", "24:30", false],
  ["P5", "service.number", "0032", true],
  ["P6", "activity.time", "16:00:00", false],
  ["P6", "activity.venue", "東京ドーム", true],
  ["BOOKING", "booking.amount", { minor: 450, currency: "NZD", scale: 2 }, true],
  ["BOOKING", "booking.amount", { minor: 450, currency: "JPY", scale: 2 }, false],
  ["BOOKING", "booking.amount", "4.50 NZD", false],
  ["TICKET", "ticket.quantity", 3, true],
  ["TICKET", "ticket.quantity", "3 adults", false],
  ["P3", "passenger_count", 2, false],
] as const)("validates the business field %s %s", (family, path, value, accepted) => {
  expect(validateUniversalV3Field(family, path, value)).toBe(accepted);
});

it("rejects a transport subtype contradicted by the candidate discriminator", () => {
  expect(validateUniversalV3Field("P5", "transport_subtype", "FERRY", "TRAIN")).toBe(false);
  expect(validateUniversalV3Field("P5", "transport_subtype", "TRAIN", "TRAIN")).toBe(true);
});
