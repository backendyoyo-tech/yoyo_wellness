export const minuteMs = 60_000;

interface MinuteInterval {
  startMinute: number;
  endMinute: number;
}

export interface WeeklyInterval extends MinuteInterval {
  day: number;
}

interface LocalSpan extends WeeklyInterval {
  date: string;
}

const weekdayNumbers: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function branchLocalSpans(
  startsAt: Date,
  endsAt: Date,
  timeZone: string,
): LocalSpan[] {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    era: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const spans: LocalSpan[] = [];

  function includeInstant(instant: number) {
    const parts = Object.fromEntries(
      formatter.formatToParts(instant).map(({ type, value }) => [type, value]),
    );
    const day = weekdayNumbers[parts.weekday ?? ''];
    if (
      day === undefined ||
      !parts.year ||
      !parts.month ||
      !parts.day ||
      !parts.hour ||
      !parts.minute
    ) {
      throw new Error('Could not resolve branch-local time.');
    }
    const localDate = new Date(0);
    const year = Number(parts.year);
    localDate.setUTCFullYear(
      parts.era === 'BC' ? 1 - year : year,
      Number(parts.month) - 1,
      Number(parts.day),
    );
    const isoDate = localDate.toISOString();
    const date = isoDate.slice(0, isoDate.indexOf('T'));
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    const previous = spans.at(-1);
    if (previous?.date === date) {
      if (previous.endMinute === minute + 1) return;
      if (previous.endMinute === minute) {
        previous.endMinute = minute + 1;
        return;
      }
    }
    spans.push({ date, day, startMinute: minute, endMinute: minute + 1 });
  }

  const end = endsAt.getTime();
  // Walk real elapsed time so a clock change never invents or removes occupied minutes.
  for (let instant = startsAt.getTime(); instant < end;) {
    const next = Math.min(end, (Math.floor(instant / minuteMs) + 1) * minuteMs);
    includeInstant(instant);
    if (next - instant > 1) includeInstant(next - 1);
    instant = next;
  }
  return spans;
}

export function coversSpans(
  hours: readonly WeeklyInterval[],
  spans: readonly LocalSpan[],
) {
  const intervals = [...hours].sort(
    (first, second) => first.startMinute - second.startMinute,
  );
  return spans.every((span) => {
    let coveredUntil = span.startMinute;
    for (const interval of intervals) {
      if (interval.day !== span.day || interval.endMinute <= coveredUntil)
        continue;
      if (interval.startMinute > coveredUntil) return false;
      coveredUntil = interval.endMinute;
      if (coveredUntil >= span.endMinute) return true;
    }
    return false;
  });
}

export function workingIntervals(
  shifts: readonly (WeeklyInterval & { breaks: readonly MinuteInterval[] })[],
) {
  return shifts.flatMap(({ day, startMinute, endMinute, breaks }) => {
    const usable: WeeklyInterval[] = [];
    let position = startMinute;
    const orderedBreaks = [...breaks].sort(
      (first, second) => first.startMinute - second.startMinute,
    );
    for (const pause of orderedBreaks) {
      const breakStart = Math.min(pause.startMinute, endMinute);
      if (position < breakStart)
        usable.push({ day, startMinute: position, endMinute: breakStart });
      position = Math.max(position, Math.min(pause.endMinute, endMinute));
    }
    if (position < endMinute)
      usable.push({ day, startMinute: position, endMinute });
    return usable;
  });
}
