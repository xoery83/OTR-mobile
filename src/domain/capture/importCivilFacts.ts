import { z } from "zod";
import { sourceReviewCivilDate } from "../trip/universalP1SourceReview";

const civilDate = z.iso.date();
const padded = (value: string | number) => String(value).padStart(2, "0");

export function normalizeImportCivilDate(raw: string): string | undefined {
  const value = raw.normalize("NFKC").trim();
  const parts = /^(\d{4})(?:年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]?|([-/.])(\d{1,2})\4(\d{1,2}))$/.exec(value);
  const iso = parts ? [parts[1], padded(parts[2] ?? parts[5]), padded(parts[3] ?? parts[6])].join("-") : value;
  try {
    return sourceReviewCivilDate(iso);
  } catch {
    return;
  }
}

// A Chinese month/day, or a dotted date followed by a Chinese clock, can inform Review.
// The trip must supply exactly one possible year.
export function suggestChineseActivityDate(text: string, start: string, end: string) {
  if (!civilDate.safeParse(start).success || !civilDate.safeParse(end).success || start > end)
    return;
  text = text.normalize("NFKC");
  const hints = [...text.matchAll(/(?<![\d./-])([0-9]{1,2})(?:[.．]|\s*月\s*)([0-9]{1,2})(?:\s*[日号號])?(?![\d./-])/g)];
  if (hints.length !== 1) return;
  const [literal, month, day] = hints[0];
  if (/(?:[0-9０-９]{2,4}|[〇零一二三四五六七八九]{2,4}|[去今明前后後下本])\s*年/.test(text))
    return;
  const after = text.slice(hints[0].index + literal.length);
  if (/^\s*(?:之前|之后|以[前后後]|之後|前|后|後|为止|為止|截止|起)/.test(after))
    return;
  if (!literal.includes("月") &&
      !/^\s*[，,、]?\s*(?:凌晨|早上|上午|中午|下午|傍晚|晚上)\s*(?:\d{1,2}|[一二三四五六七八九十两兩]{1,3})\s*[点點时時]/.test(after))
    return;
  const firstYear = Number(start.slice(0, 4)),
    lastYear = Number(end.slice(0, 4));
  if (lastYear - firstYear > 1) return;
  const matches = [...new Set([firstYear, lastYear])].map(
    (year) => `${String(year).padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
  ).filter((candidate) => candidate >= start && candidate <= end && civilDate.safeParse(candidate).success);
  return matches.length === 1 ? matches[0] : undefined;
}

// Normalize an authored clock without assigning a timezone.
export function normalizeImportCivilTime(raw: string): string {
  const value = raw.normalize("NFKC").trim();
  const clock24 = /^(\d{1,2}):([0-5]\d)(:[0-5]\d(?:\.\d{1,6})?)?$/.exec(value);
  if (clock24 && Number(clock24[1]) < 24)
    return `${padded(clock24[1])}:${clock24[2]}${clock24[3] ?? ""}`;
  const clock12 = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)$/i.exec(value);
  if (clock12 && Number(clock12[1]) >= 1 && Number(clock12[1]) <= 12)
    return `${padded(Number(clock12[1]) % 12 + (clock12[3].toLowerCase() === "pm" ? 12 : 0))}:${clock12[2] ?? "00"}`;
  const match = /^(凌晨|早上|上午|中午|下午|傍晚|晚上)\s*(\d{1,2}|[一二三四五六七八九十两兩]{1,3})\s*[点點时時](?:\s*(半|\d{1,2})\s*分?)?$/.exec(value);
  if (!match) return raw;
  const [, period, hours, minutes] = match;
  const digit = (word: string) => ({ 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 })[word];
  const [tens, ones] = hours.split("十");
  const hour = /^\d+$/.test(hours) ? Number(hours) :
    ones === undefined ? digit(tens) : (tens ? digit(tens) ?? NaN : 1) * 10 + (ones ? digit(ones) ?? NaN : 0);
  const minute = minutes === "半" ? 30 : Number(minutes ?? 0);
  if (hour === undefined || !Number.isInteger(hour) || hour < 1 || hour > 12 || minute > 59)
    return raw;
  if ((period === "中午" && ![11, 12, 1, 2].includes(hour)) ||
      (hour === 12 && ["早上", "上午", "傍晚", "晚上"].includes(period)))
    return raw;
  const pm = ["下午", "傍晚", "晚上"].includes(period) || (period === "中午" && hour <= 2);
  const clock = pm || period === "中午" && hour === 12 ? hour % 12 + 12 : hour % 12;
  return [clock, minute].map(padded).join(":");
}
