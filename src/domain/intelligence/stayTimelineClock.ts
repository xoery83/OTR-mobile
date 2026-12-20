const stayTimelineLabels = {
  startTime: /^(?:planned|actual) (?:arrival|check[ -]?in):[ \t]*((?:[01]\d|2[0-3]):[0-5]\d)$/i,
  endTime: /^(?:planned|actual) (?:departure|check[ -]?out):[ \t]*((?:[01]\d|2[0-3]):[0-5]\d)$/i,
};

export type StayTimelineClock = keyof typeof stayTimelineLabels;

export function stayTimelineClockOnLine(field: StayTimelineClock, line: string) {
  return stayTimelineLabels[field].exec(line.trim())?.[1];
}

export function explicitStayTimelineClock(field: StayTimelineClock, text: string) {
  const clocks = new Set(text.split(/[\r\n\f]/).flatMap((line) => {
    const clock = stayTimelineClockOnLine(field, line);
    return clock ? [clock] : [];
  }));
  return clocks.size === 1 ? clocks.values().next().value : undefined;
}
