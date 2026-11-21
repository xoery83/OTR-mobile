import type { FlightRequest } from "./aiFormProviderContracts";

const departure = "(?:departure|departs?|departing|origin)";
const arrival = "(?:arrival|arrives?|arriving|destination)";
const roles: Record<string, readonly [string, string]> = {
  originCode: [departure, "(?:airport|code|from)?"],
  originName: [departure, "(?:airport|name|from)?"],
  originTerminal: [departure, "terminal"],
  departureDate: [departure, "(?:date|on)?"],
  departureTime: [departure, "(?:time|at)?"],
  departureZone: [departure, "(?:time[ -]?zone|zone)"],
  destinationCode: [arrival, "(?:airport|code|at|in)?"],
  destinationName: [arrival, "(?:airport|name|at|in)?"],
  destinationTerminal: [arrival, "terminal"],
  arrivalDate: [arrival, "(?:date|on)?"],
  arrivalTime: [arrival, "(?:time|at)?"],
  arrivalZone: [arrival, "(?:time[ -]?zone|zone)"],
};
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exact = (value: string) => `(?<![\\p{L}\\p{N}])${escape(value)}(?![\\p{L}\\p{N}])`;

export function flightCitation(
  query: FlightRequest,
  field: string,
  value: string,
  quote: string,
  sourceText: string,
) {
  if (!new RegExp(exact(value), "u").test(quote)) return "REJECTED";
  const role = Object.hasOwn(roles, field) ? roles[field] : undefined;
  const hasRole = (
    [label, qualifier]: readonly [string, string],
    fact: string,
    text = quote,
  ) =>
    // Only accept tightly labelled clauses; summaries without explicit roles stay references.
    new RegExp(
      `(?:^|[|;\\n])\\s*${label}\\b\\s*${qualifier}\\s*[:=]?\\s+${exact(fact)}(?=\\s*[.!]?\\s*(?:[|;\\n]|$))`,
      "iu",
    ).test(text);
  if (role && !hasRole(role, value)) {
    const opposite = [role[0] === departure ? arrival : departure, role[1]] as const;
    if (
      hasRole(opposite, value) ||
      (hasRole(opposite, value, sourceText) && !hasRole(role, value, sourceText))
    )
      return "REJECTED";
    return "REFERENCE";
  }
  const services = quote.split(/[|;\n]/).flatMap((clause) => {
    const identified =
      /^\s*(?:flight\s+([A-Z0-9]{2,3}[0-9]{1,5}[A-Z]?)\b|([A-Z0-9]{2,3}[0-9]{1,5}[A-Z]?)\s*$)/i.exec(
        clause,
      );
    return identified ? [(identified[1] ?? identified[2]).toUpperCase()] : [];
  });
  const start = sourceText.indexOf(quote);
  const completeExcerpt =
    start >= 0 &&
    (start === 0 || /[|;\n][ \t]*$/.test(sourceText.slice(0, start))) &&
    /^[ \t]*(?:[|;\n]|$)/.test(sourceText.slice(start + quote.length));
  return completeExcerpt &&
    services.length === 1 &&
    services[0] === query.flightNumber &&
    hasRole(roles.departureDate, query.departureDate)
    ? "DATED"
    : "REFERENCE";
}
