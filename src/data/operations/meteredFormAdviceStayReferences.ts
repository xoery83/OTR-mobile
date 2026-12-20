import type { CaptureLocalExtraction } from "@/native/captureLocalExtraction";

const propertyLabel = /^(?:stay(?!\s+dates?\b)|(?:property|hotel|lodging|accommodation)(?: name)?|name|(?:住宿|酒店|旅馆)(?:名称)?)(?:[:：]\s*|\s+)([^\d\s].*)$/iu;
const nextBooking = /^(?:(?:booking|reservation|confirmation)(?:\s+(?:summary|details|#?\d+))?|(?:预订|确认)(?:详情|信息|\s*#?\d+))[:：]?$/iu;
const bookingId = /^(?:(?:booking|reservation|confirmation)(?:\s+(?:reference|ref|number|id|code))|(?:预订|确认)(?:编号|号码))[:：\s]/iu;
const lodgingHeading = /^[\p{L}][\p{L}\p{M}\p{N} .'’&-]* (?:hotel|motel|lodge|resort|inn|apartments|hostel|hut|cottage|cabin)$/iu;
const arrivalLabel = /^((?:(?:permitted|allowed|property) check[ -]?in(?: hours| window)?|check[ -]?in (?:hours|window)|允许入住时段|入住时间范围))[:：\s]+(.+)$/iu;
const departureLabel = /^((?:(?:permitted|allowed|property) check[ -]?out(?: hours| deadline)?|check[ -]?out (?:hours|deadline)|最晚退房|允许退房时段))[:：\s]+(.+)$/iu;
const roomLabel = /^((?:room type|room category|rooms?|客房|房型|房间))[:：\s]+(.+)$/iu;
const clock = /(?:^|[^\d])(?:[01]?\d|2[0-3]):[0-5]\d(?!\d)/u;
const unavailable = /^(?:unknown|not (?:specified|provided|available)|n\/a|[-–—]+|未知|未提供)(?:[.。])?$/iu;

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");

type EvidenceRow = { text: string; confirmed: boolean; cells?: readonly string[] };

function recognizedRows(observations: NonNullable<CaptureLocalExtraction["observations"]>) {
  const ordered = observations
    .map(({ text, confidence, boundingBox: { x, y, width, height } }) => ({
      text, confidence, x, width, center: y + height / 2, height,
    }))
    .sort((left, right) => left.center - right.center);
  const rows: (typeof ordered)[] = [];
  for (const entry of ordered) {
    const row = rows.at(-1);
    const anchor = row?.[0];
    if (row && anchor && Math.abs(anchor.center - entry.center) <= Math.min(anchor.height, entry.height) / 3) {
      row.push(entry);
    } else {
      rows.push([entry]);
    }
  }
  return rows.map((row): EvidenceRow => {
    const [left, right] = row.sort((a, b) => a.x - b.x);
    const singleRow = row.length === 1 || (row.length === 2 && left.x + left.width <= right.x);
    const cells = row.map(({ text }) => text);
    return {
      text: cells.join(" "),
      confirmed: singleRow && row.every(({ confidence }) => confidence >= 0.85),
      ...(cells.length > 1 && { cells }),
    };
  });
}

type Source = Pick<CaptureLocalExtraction, "text" | "pages" | "observations">;

export function stayFormReferences(source: Source, title: string, otherTitles: readonly string[]) {
  const property = normalize(title);
  if (!property || otherTitles.some((other) => !other.trim() || normalize(other) === property)) return [];
  const textBytes = source.pages ? new TextEncoder().encode(source.text) : null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const textRows = (text: string) => text.split(/\r?\n/u).map((line): EvidenceRow => ({
    text: line, confirmed: true,
  }));
  const sections = source.pages && textBytes
    ? source.pages.map(({ start, end }) => textRows(decoder.decode(textBytes.subarray(start, end))))
    : [source.observations ? recognizedRows(source.observations) : textRows(source.text)];
  const matching = sections.flatMap((rows) => {
    const headers = rows.flatMap(({ text, confirmed, cells }, index) => {
      const names = new Set<string>();
      const readHeading = (raw: string) => {
        const line = raw.trim();
        if (arrivalLabel.test(line) || departureLabel.test(line)) return;
        const title = propertyLabel.exec(line)?.[1];
        if (title) names.add(normalize(title));
      };
      readHeading(text);
      cells?.forEach(readHeading);
      return [...names].map((title) => ({ title, confirmed, index }));
    });
    if (headers.length !== 1 || !headers[0].confirmed || headers[0].title !== property) return [];
    const afterProperty = rows.slice(headers[0].index + 1);
    let bookingIds = 0;
    const boundary = afterProperty.findIndex(({ text, cells }) => {
      const line = text.trim();
      const otherLodging = (raw: string) => lodgingHeading.test(raw) && normalize(raw) !== property && !roomLabel.test(raw);
      return nextBooking.test(line) || (bookingId.test(line) && ++bookingIds > 1) ||
        otherLodging(line) || cells?.some((cell) => otherLodging(cell.trim()));
    });
    const section = boundary === -1 ? afterProperty : afterProperty.slice(0, boundary);
    const words = (line: string) => " " + normalize(line).replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
    const ambiguous = otherTitles.some((other) =>
      afterProperty.some(({ text }) => words(text).includes(words(other))),
    );
    return ambiguous ? [] : [section];
  });
  if (matching.length !== 1) return [];

  const references = [arrivalLabel, departureLabel, roomLabel].flatMap((pattern) => {
    const matches = matching[0].flatMap(({ text, confirmed }) => {
      const match = pattern.exec(text.trim());
      if (!confirmed || !match) return [];
      const [, label, value] = match;
      if (value.length > 320 || unavailable.test(value) || (pattern !== roomLabel && !clock.test(value))) return [];
      return [{ label, value }];
    });
    return matches.length === 1 ? matches : [];
  });
  return references;
}
