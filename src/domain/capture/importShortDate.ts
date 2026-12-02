import { z } from "zod";

// A Chinese month/day directly followed by a time can prefill Review.
// The trip must supply exactly one possible year.
export function suggestChineseActivityDate(text: string, start: string, end: string) {
  const date = z.iso.date();
  if (!date.safeParse(start).success || !date.safeParse(end).success || start > end)
    return;
  const hints = [...text.matchAll(/(?<![\d./-])([0-9]{1,2})(?:[.．]|\s*月\s*)([0-9]{1,2})(?:\s*[日号號])?(?![\d./-])/g)];
  if (hints.length !== 1) return;
  const [literal, month, day] = hints[0];
  if (/(?:[0-9０-９]{2,4}|[〇零一二三四五六七八九]{2,4}|[去今明前后後下本])\s*年/.test(text))
    return;
  const after = text.slice(hints[0].index + literal.length);
  if (!/^\s*(?:凌晨|早上|上午|中午|下午|傍晚|晚上)\s*(?:\d{1,2}|[一二三四五六七八九十两兩]{1,3})\s*[点點时時]/.test(after))
    return;
  const firstYear = Number(start.slice(0, 4)),
    lastYear = Number(end.slice(0, 4));
  if (lastYear - firstYear > 1) return;
  const matches = [...new Set([firstYear, lastYear])].map(
    (year) => `${String(year).padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
  ).filter((candidate) => candidate >= start && candidate <= end && date.safeParse(candidate).success);
  return matches.length === 1 ? matches[0] : undefined;
}
