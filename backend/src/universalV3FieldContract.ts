import { z } from "zod";
import { allowedPaths, subtypes } from "../frozen-workbench/scripts/import-workbench/llm-first";
import { fields as flightFields } from "../../src/domain/intelligence/flightEnrichmentContracts";
import { isValidMoney } from "../../src/domain/ledger/money";
import { itinerary_eventsSchema, trip_entitlementsSchema } from "../../src/domain/trip/tripCoreV2";

export const universalV3Money = z.strictObject({
  minor: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  scale: z.number().int().min(0).max(4),
}).refine(isValidMoney);

const types = {
  text: {
    format: "nonempty string, retaining source spelling for names, references and labels",
    schema: z.string().trim().min(1).max(320),
  },
  date: { format: "calendar date YYYY-MM-DD", schema: flightFields.departureLocalDate },
  time: { format: "24-hour civil clock HH:mm", schema: flightFields.departureLocalTime },
  flight: { format: "uppercase flight number, such as NZ123", schema: flightFields.flightNumber },
  airport: { format: "uppercase three-letter IATA code", schema: flightFields.departureAirport },
  category: {
    format: "POI, DINING, SHOPPING, HIKE, APPOINTMENT or GENERAL",
    schema: itinerary_eventsSchema.shape.activity_category.unwrap(),
  },
  transport: {
    format: "the exact existing subtype of this item",
    schema: z.enum(["FLIGHT", "TRAIN", "BUS", "FERRY"]),
  },
  money: { format: "{minor: integer, currency: ISO 4217 code, scale: currency precision}", schema: universalV3Money },
  quantity: { format: "positive whole number", schema: trip_entitlementsSchema.shape.quantity.unwrap() },
} as const;

type Rule = keyof typeof types;
type Family = keyof typeof allowedPaths;
const itemRules: Record<string, Rule> = {
  "activity.name": "text",
  "activity.date": "date",
  "activity.time": "time",
  "activity.location": "text",
  "activity.description": "text",
  "activity.category": "category",
  "activity.venue": "text",
  "title": "text",
  "schedule.start.local_date": "date",
  "schedule.start.local_time": "time",
  "schedule.end.local_date": "date",
  "place.authored_label": "text",
  "service": "text",
  "service.number": "text",
  "flight_number": "flight",
  "marketing_flight": "flight",
  "operating_flight": "flight",
  "origin.place_label": "text",
  "destination.place_label": "text",
  "origin.airport_code": "airport",
  "destination.airport_code": "airport",
  "origin.local_date": "date",
  "origin.local_time": "time",
  "destination.local_date": "date",
  "destination.local_time": "time",
  "transport_subtype": "transport",
  "property.name": "text",
  "property.address": "text",
  "check_in.date": "date",
  "check_in.time": "time",
  "check_out.date": "date",
  "check_out.time": "time",
  "checkin.local_date": "date",
  "checkout.local_date": "date",
  "room.type": "text",
  "guest.name": "text",
  "rental.company": "text",
  "rental.category": "text",
  "agency.name": "text",
  "pickup.place": "text",
  "pickup.place_label": "text",
  "pickup.date": "date",
  "pickup.time": "time",
  "return.place": "text",
  "return.date": "date",
  "return.time": "time",
  "driver.name": "text",
  "operator": "text",
  "operator.name": "text",
  "platform": "text",
};

const relatedRules = {
  BOOKING: { "booking.supplier": "text", "booking.reference": "text", "booking.amount": "money" },
  TICKET: { "ticket.label": "text", "entitlement.label": "text", "ticket.quantity": "quantity" },
} satisfies Record<string, Record<string, Rule>>;

type Owner = Family | keyof typeof relatedRules;
function lookup(owner: Owner, path: string) {
  if (owner === "BOOKING" || owner === "TICKET") {
    const rules: Record<string, Rule> = relatedRules[owner];
    return Object.hasOwn(rules, path) ? rules[path] : undefined;
  }
  return allowedPaths[owner].has(path) && Object.hasOwn(itemRules, path) ? itemRules[path] : undefined;
}

export function universalV3FieldKind(owner: Owner, path: string) {
  return lookup(owner, path);
}

export function validateUniversalV3Field(owner: Owner, path: string, value: unknown, subtype?: string) {
  const kind = lookup(owner, path);
  if (!kind || !types[kind].schema.safeParse(value).success) return false;
  return kind !== "transport" || value === subtype;
}

export const universalV3FieldPrompt = [
  ...Object.entries(types).map(([rule, { format }]) => `${rule}: ${format}.`),
  ...Object.entries(allowedPaths).map(([family, paths]) =>
    `${family} types: ${subtypes[family as Family].join(", ")}. Fields: ${[...paths].map(
      (path) => `${path}=${itemRules[path]}`,
    ).join(", ")}.`
  ),
  ...Object.entries(relatedRules).map(([owner, rules]) =>
    `${owner} fields: ${Object.entries(rules).map(([path, rule]) => `${path}=${rule}`).join(", ")}.`
  ),
].join("\n");
