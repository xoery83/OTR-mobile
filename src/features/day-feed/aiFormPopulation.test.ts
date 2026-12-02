import { expect, it } from "vitest";
import {
  adviceResponse,
  type AiFamily,
  type AiObject,
} from "@/domain/intelligence/aiFormContracts";
import { emptyFlightSegment } from "./manualFlightFormFields";
import { planFormPopulation } from "./aiFormPopulation";

const object = (
  fields: AiObject["fields"],
  uncertainFields: string[] = [],
): AiObject => ({
  ref: "o1",
  fields,
  sourceIds: ["s1"],
  uncertainFields,
  observations: [],
});

it.each([
  ["P2", { flightNumberLiteral: "NZ1", departureDate: "2026-12-12" }],
  ["P3", { title: "Harbour Stay", startDate: "2026-12-12" }],
  ["P4", { title: "Rental", pickupLocation: "Airport" }],
  ["P5", { title: "Ferry", transportType: "FERRY", arrivalTime: "19:30" }],
] as const)("parses zero, one and multiple advisory objects for %s", (family, fields) => {
  const parse = adviceResponse(family as AiFamily, "CREATE").parse;
  const result = {
    version: "otr.form-assist/1",
    fieldContract: "OTR-AI-FORM-FIELDS-V2-2026-11-21.1",
    requestId: "request",
    formId: "form",
    family,
    mode: "CREATE",
    coverage: "COMPLETE",
    issues: [],
    sources: [{ id: "s1", kind: "TEXT", label: "Fixture" }],
  };
  for (const objects of [
    [],
    [object(fields)],
    [object(fields), { ...object(fields), ref: "o2" }],
  ])
    expect(parse({ ...result, objects }).objects).toEqual(objects);
});

it("preserves user text, explicit clears and unsupported values with one replacement patch", () => {
  const fields = { title: "Manual", location: "", startDate: "", endDate: "" };
  const result = planFormPopulation(
    fields,
    object(
      {
        title: "Suggested",
        location: "North",
        startDate: "2026-12-12",
        endDate: "2026-12-13",
        description: "Observation",
      },
      ["endDate"],
    ),
    new Set(["location"]),
  );
  expect(result.blank).toEqual({ startDate: "2026-12-12" });
  expect(result.replacement).toEqual({ title: "Suggested", location: "North" });
  expect(result.references).toEqual(["2026-12-13", "Observation"]);
  expect(fields.title).toBe("Manual");
});

it("keeps unrelated vehicle details when filling and confirming rental fields", () => {
  const state = {
    rentalDetails: { supplier: "", verifiedPlate: "ORIGINAL", orSimilar: true },
  };
  const result = planFormPopulation(
    state,
    object({
      rentalDetails: { supplier: "Desk", verifiedPlate: "NEW" },
    }),
    new Set(),
  );
  expect(result.blank).toEqual({
    rentalDetails: { supplier: "Desk", verifiedPlate: "ORIGINAL", orSimilar: true },
  });
  expect(result.replacement).toEqual({
    rentalDetails: { supplier: "Desk", verifiedPlate: "NEW", orSimilar: true },
  });
});

it("only fills linked Flight evidence, holds unmatched identifiers and never invents arrival clocks", () => {
  const state = {
    ...emptyFlightSegment("leg"),
    flightNumberLiteral: "NZ1",
    departureDate: "2026-12-12",
  };
  const result = planFormPopulation(
    state,
    {
      ...object(
        {
          originCode: "JFK",
          destinationCode: "AKL",
          arrivalDate: "2026-12-14",
          arrivalTime: "18:30",
          departureTime: "09:00",
        },
        ["arrivalDate"],
      ),
      quotes: [
        { field: "originCode", sourceId: "s1", text: "Origin JFK" },
        { field: "arrivalTime", sourceId: "s1", text: "Arrival 18:30" },
      ],
    },
    new Set(),
    { automatic: true },
  );
  expect(result.blank).toEqual({ originCode: "JFK" });
  expect(result.references).toEqual(expect.arrayContaining(["AKL", "18:30", "09:00"]));
  const mismatch = planFormPopulation(
    state,
    object({
      flightNumberLiteral: "NZ2",
      originCode: "AKL",
    }),
    new Set(),
  );
  expect(mismatch.blank).toEqual({});
  expect(mismatch.replacement).toEqual({ flightNumberLiteral: "NZ2", originCode: "AKL" });
});

it("replaces an untouched P5 Create default only with an observed supported type", () => {
  const fields = { title: "", transportType: "TRAIN" };
  expect(
    planFormPopulation(fields, object({ transportType: "FERRY" }), new Set(), {
      untouchedTransportDefault: true,
    }).blank,
  ).toEqual({ transportType: "FERRY" });
  expect(
    planFormPopulation(fields, object({ title: "Cable car" }), new Set(), {
      untouchedTransportDefault: true,
    }).blank,
  ).toEqual({ title: "Cable car" });
  expect(
    planFormPopulation(
      fields,
      object({ transportType: "FERRY" }),
      new Set(["transportType"]),
    ).replacement,
  ).toEqual({ transportType: "FERRY" });
});

it.each([
  { transportType: "FERRY", departureDate: "2026-12-12" },
  { transportType: "TRAIN", departureDate: "2026-12-13" },
])("holds P5 route details when the existing service conflicts with %j", (anchor) => {
  const current = {
    title: "Existing train", transportType: "TRAIN", departureDate: "2026-12-12",
    departureLocation: "", departureTime: "", arrivalLocation: "",
  };
  const suggested = {
    ...anchor, departureLocation: "Wellington", departureTime: "14:15", arrivalLocation: "Picton",
  };
  const result = planFormPopulation(current, object(suggested), new Set());
  expect(result.blank).toEqual({});
  const changed = Object.fromEntries(Object.entries(suggested).filter(([key, value]) =>
    current[key as keyof typeof current] !== value));
  expect(result.replacement).toEqual(changed);
});

it("fills the route for a matching P5 or an untouched Create transport type", () => {
  const current = { title: "", transportType: "TRAIN", departureDate: "", departureLocation: "" };
  const fields = { transportType: "FERRY", departureDate: "2026-12-12", departureLocation: "Wellington" };
  const suggestion = object(fields);
  expect(planFormPopulation(current, suggestion, new Set(), {
    untouchedTransportDefault: true,
  }).blank).toEqual(fields);
  const { transportType, ...route } = fields;
  expect(planFormPopulation({ ...current, transportType }, suggestion, new Set()).blank).toEqual(route);
});

it.each(["stay", "rental"] as const)(
  "holds the whole %s date range when the proposed start date conflicts",
  (kind) => {
    const draft = {
      title: "",
      startDate: "2026-12-20",
      startTime: "",
      endDate: "",
      endTime: "",
      ...(kind === "stay" ? { location: "" } : { pickupLocation: "" }),
    };
    const times = {
      startDate: "2026-12-21",
      startTime: "15:00",
      endDate: "2026-12-23",
      endTime: "10:00",
    };
    const result = planFormPopulation(draft, object({ title: "Reservation", ...times }), new Set());
    expect(result.blank).toEqual({ title: "Reservation" });
    expect(result.replacement).toEqual(times);
  },
);

it("fills a matching stay range and ignores an uncertain conflicting date", () => {
  const draft = { startDate: "2026-12-20", startTime: "", endDate: "", endTime: "" };
  const checkout = { endDate: "2026-12-23", endTime: "10:00" };
  expect(planFormPopulation(
    draft, object({ startDate: draft.startDate, ...checkout }), new Set(),
  ).blank).toEqual(checkout);
  const result = planFormPopulation(
    draft, object({ startDate: "2026-12-21", ...checkout }, ["startDate"]), new Set(),
  );
  expect(result.blank).toEqual(checkout);
  expect(result.references).toEqual(["2026-12-21"]);
});
