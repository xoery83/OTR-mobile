import type { AiObject } from "@/domain/intelligence/aiFormContracts";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";

export type FormSuggestion = {
  object: AiObject;
  originals: readonly ManualFormOriginal[];
};

export function makePastedOriginal(title: string, text: string): ManualFormOriginal {
  return { title, mediaType: "text/plain", bytes: new TextEncoder().encode(text) };
}

export function planFormPopulation<T extends object>(
  fields: T,
  object: AiObject,
  touched: ReadonlySet<string>,
  options: { untouchedTransportDefault?: boolean; automatic?: boolean } = {},
) {
  const blank = {} as Partial<T>;
  const replacement = {} as Partial<T>;
  const references: string[] = [];
  const conflicts: string[] = [];
  const current = fields as Record<string, unknown>;
  const input = object.fields as Record<string, unknown>;
  const entries = Object.entries(input).flatMap(([key, value]) =>
    key === "rentalDetails" && value && typeof value === "object"
      ? Object.entries(value).map(
          ([detail, v]) => [`rentalDetails.${detail}`, v] as const,
        )
      : [[key, value] as const],
  );
  const differs = (path: string) => {
    const old = current[path];
    return (
      typeof old === "string" &&
      old.trim() &&
      input[path] !== undefined &&
      input[path] !== old
    );
  };
  const isFlight = "flightNumberLiteral" in current;
  const flightAnchorConflict =
    isFlight && ["flightNumberLiteral", "departureDate"].some(differs);
  const untouchedTransportDefault =
    options.untouchedTransportDefault && !touched.has("transportType");
  const transportAnchorConflict =
    "transportType" in current &&
    (differs("departureDate") || (!untouchedTransportDefault && differs("transportType")));
  const stayOrRentalDates = ["startDate", "endDate"];
  const stayOrRentalDateConflict =
    stayOrRentalDates.every((path) => Object.hasOwn(current, path)) &&
    stayOrRentalDates.some((path) =>
      !object.uncertainFields.includes(path) && differs(path),
    );
  const origin = new Set([
    "originCode",
    "originName",
    "originTerminal",
    "departureTime",
    "departureZone",
  ]);
  const destination = new Set([
    "destinationCode",
    "destinationName",
    "destinationTerminal",
    "arrivalDate",
    "arrivalTime",
    "arrivalZone",
  ]);
  const originConflict = isFlight && ["originCode", "departureZone"].some(differs);
  const destinationConflict =
    isFlight && ["destinationCode", "arrivalDate", "arrivalZone"].some(differs);
  const holdArrivalClock = Boolean(
    input.arrivalTime &&
    "flightNumberLiteral" in current &&
    (!input.arrivalDate || object.uncertainFields.includes("arrivalDate")),
  );
  for (const [path, value] of entries) {
    if (typeof value !== "string") continue;
    const [key, detail] = path.split(".");
    const original = detail
      ? (current[key] as Record<string, unknown> | undefined)?.[detail]
      : current[key];
    if (
      !Object.hasOwn(current, key) ||
      (detail && !current[key]) ||
      object.uncertainFields.includes(path) ||
      (options.automatic && !object.quotes?.some(({ field }) => field === path)) ||
      (path === "arrivalTime" && holdArrivalClock)
    ) {
      references.push(value);
      continue;
    }
    if (
      original === value &&
      !(key === "transportType" && untouchedTransportDefault)
    )
      continue;
    const empty =
      original == null ||
      original === "" ||
      (key === "transportType" && untouchedTransportDefault);
    const replace =
      !empty ||
      touched.has(path) ||
      flightAnchorConflict ||
      transportAnchorConflict ||
      (stayOrRentalDateConflict &&
        (key === "startDate" || key === "endDate" || key === "startTime" || key === "endTime")) ||
      (originConflict && origin.has(path)) ||
      (destinationConflict && destination.has(path));
    const target = (replace ? replacement : blank) as Record<string, unknown>;
    target[key] = detail
      ? { ...(current[key] as object), ...(target[key] as object), [detail]: value }
      : value;
    if (replace) conflicts.push(original ? `${original} → ${value}` : value);
  }
  if ("rentalDetails" in blank && "rentalDetails" in replacement) {
    const changedDetails = Object.fromEntries(
      Object.entries(replacement.rentalDetails as object).filter(
        ([key, value]) =>
          value !== (current.rentalDetails as Record<string, unknown>)[key],
      ),
    );
    replacement.rentalDetails = {
      ...(blank.rentalDetails as object),
      ...changedDetails,
    } as T[Extract<keyof T, "rentalDetails">];
  }
  return { blank, replacement, references, conflicts };
}
