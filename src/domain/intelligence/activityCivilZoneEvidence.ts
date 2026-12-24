import { civilDate, zone } from "./flightEnrichmentContracts";

const activityLine = /^(?<title>.+?)(?:[ \t]*[:：–—][ \t]*|[ \t]+)(?<date>\d{4}-\d{2}-\d{2})[ \t]+(?<clock>(?:[01]\d|2[0-3]):[0-5]\d)[ \t]+(?<zone>[A-Za-z0-9_+.-]+(?:\/[A-Za-z0-9_+.-]+)+)$/u;

export function readActivityCivilZoneLine(line: string) {
  if (line.length > 320 || /[\r\n\f]/.test(line)) return;
  const fields = activityLine.exec(line.trim())?.groups;
  const title = fields?.title.trim();
  if (!fields || !title || !civilDate.safeParse(fields.date).success || !zone.safeParse(fields.zone).success)
    return;
  return { title, date: fields.date, clock: fields.clock, zone: fields.zone };
}
