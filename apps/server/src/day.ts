// Calendar days as 'YYYY-MM-DD' strings.

const MS_PER_DAY = 86_400_000;
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * The calendar day at `now` in an IANA time zone, e.g. 'America/New_York'.
 * Uses the zone's real rules, so daylight saving time is handled
 * (a fixed UTC offset would be an hour off for half the year in the US).
 */
export function dayFor(now: Date, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Throws a clear error for a misspelled time zone instead of failing on the first request. */
export function assertTimeZone(timeZone: string) {
  try {
    dayFor(new Date(), timeZone);
  } catch {
    throw new Error(`Invalid DAILY_TIMEZONE "${timeZone}". Use an IANA name such as America/New_York.`);
  }
}

export function addDays(day: string, n: number): string {
  return new Date(toDate(day).getTime() + n * MS_PER_DAY).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / MS_PER_DAY);
}

/** Challenge number: the epoch day is #1. */
export const dayNumber = (day: string, epoch: string) => daysBetween(epoch, day) + 1;
