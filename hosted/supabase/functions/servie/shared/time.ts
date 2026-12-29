// Days and moments. A day is the text YYYY-MM-DD, which compares as it sorts; a moment is the text that
// Postgres writes in UTC, such as 2026-12-28 09:30:00.123456+00.

const DAY_MS = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

export const addDays = (day: string, count: number): string => new Date(utc(day) + count * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => (utc(to) - utc(from)) / DAY_MS;
/** 0 is Monday, as in Python. */
export const weekday = (day: string): number => (new Date(utc(day)).getUTCDay() + 6) % 7;

export function addMonths(day: string, count: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month - 1 + count + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + count, Math.min(date, last))).toISOString().slice(0, 10);
}

export function isoWeek(day: string): { year: number; week: number } {
  const thursday = addDays(day, 3 - weekday(day));
  const year = Number(thursday.slice(0, 4));
  return { year, week: Math.floor(daysBetween(`${year}-01-01`, thursday) / 7) + 1 };
}

function parts(stamp: string): { seconds: string; fraction: string } {
  const [, day, time, fraction = ""] = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?/.exec(stamp)!;
  return { seconds: `${day}T${time}`, fraction: fraction && `.${fraction.padEnd(6, "0")}` };
}

/** A stored moment as the API writes it (schemas.UtcDateTime): 2026-12-28T09:30:00.123456+00:00. */
export function utcIso(stamp: string): string;
export function utcIso(stamp: string | null): string | null;
export function utcIso(stamp: string | null): string | null {
  if (stamp === null) return null;
  const { seconds, fraction } = parts(stamp);
  return `${seconds}${fraction}+00:00`;
}

/** A ticket's time, which is stored as the clock on the wall showed it (schemas.LocalDateTime). */
export const localIso = (stamp: string | null): string | null => stamp === null ? null : parts(stamp).seconds;

/** What Python's date.isoformat() of a stored day gives: the text itself. */
export const dayOf = (stamp: string): string => stamp.slice(0, 10);
