import { civilDate, zone } from "./flightEnrichmentContracts";

const endpointLine = /^(?<label>departure|arrival)(?:[ \t]+local)?(?:[ \t]*:[ \t]*|[ \t]+)(?<date>\d{4}-\d{2}-\d{2})[ \t]+(?<clock>(?:[01]\d|2[0-3]):[0-5]\d)[ \t]+(?<zone>[A-Za-z0-9_+.-]+(?:\/[A-Za-z0-9_+.-]+)+)$/i;

export function readFlightCivilZoneLine(line: string) {
  if (/[\r\n\f]/.test(line)) return;
  const fields = endpointLine.exec(line.trim())?.groups;
  if (!fields || !civilDate.safeParse(fields.date).success || !zone.safeParse(fields.zone).success)
    return;
  return {
    endpoint: fields.label.toLowerCase() === "departure" ? "origin" as const : "destination" as const,
    date: fields.date,
    clock: fields.clock,
    zone: fields.zone,
  };
}
