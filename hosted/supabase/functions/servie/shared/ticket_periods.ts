// Periods of the ticket pages: their names, what each is compared with, and the points of a chart
// (backend/app/ticket_periods.py). A span is two days, both inside it. Weeks begin on Monday.
import { refuse } from "./errors.ts";
import { round1 } from "./python.ts";
import { addDays, daysBetween, isoWeek, weekday } from "./time.ts";

export type Span = readonly [string, string];
export type Grain = "day" | "week" | "month";
export type Compare = "prev" | "yoy" | "none";
export interface Bucket { key: string; label: string; start: string; end: string }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const WEEK_DAYS = 7;
const DAY_MAX_DAYS = 31, WEEK_MAX_DAYS = 183;
const YOY_SHIFT_MAX_DAYS = 92, YOY_SHIFT = 364;  // 364 keeps the weekdays in line
const FY_MIN_MONTHS = 3;
// A chart of ten thousand years would use up the processor time of a request.
const FIRST_YEAR = 1900, LAST_YEAR = 2199;

const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const twoDigits = (n: number) => String(n).padStart(2, "0");

/** null for "", the day itself, or a 400. */
export function parseDay(value: string, field: string): string | null {
  if (!value) return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== value) refuse(400, `${field} must be YYYY-MM-DD`);
  const [year] = parts(value);
  if (year < FIRST_YEAR || year > LAST_YEAR) refuse(400, `${field} must be between ${FIRST_YEAR} and ${LAST_YEAR}`);
  return value;
}

export const monday = (day: string) => addDays(day, -weekday(day));
export const spanDays = ([from, to]: Span) => daysBetween(from, to) + 1;
export const overlaps = (a: Span, b: Span) => a[0] <= b[1] && b[0] <= a[1];
export const isSingleWeek = (span: Span) => weekday(span[0]) === 0 && spanDays(span) === WEEK_DAYS;

/** Percent change, null when there is nothing to compare with: never a false +100%. */
export const deltaPct = (now: number, before: number | null): number | null => before ? round1((now - before) * 100 / before) : null;

/** The first day of the month that many months away. */
export function monthStart(day: string, months = 0): string {
  const [year, month] = parts(day);
  const at = year * 12 + month - 1 + months;
  return `${String(Math.floor(at / 12)).padStart(4, "0")}-${twoDigits(at % 12 + 1)}-01`;
}

/** The calendar months that the span is exactly, or 0. */
export function wholeMonths([from, to]: Span): number {
  if (!from.endsWith("-01") || !addDays(to, 1).endsWith("-01")) return 0;
  const [a, b] = [parts(from), parts(to)];
  return (b[0] - a[0]) * 12 + b[1] - a[1] + 1;
}

export function fmtDay(day: string, withYear = true): string {
  const [year, month, date] = parts(day);
  return `${date} ${MONTHS[month - 1]}${withYear ? ` ${year}` : ""}`;
}

/** "13 Jul", "13-14 Jul" or "30 Jun to 1 Jul". */
export function shortSpan([from, to]: Span): string {
  if (from === to) return fmtDay(from, false);
  // the month alone, as the Python compares it
  if (from.slice(5, 7) === to.slice(5, 7)) return `${parts(from)[2]}-${fmtDay(to, false)}`;
  return `${fmtDay(from, false)} to ${fmtDay(to, false)}`;
}

function spanText(from: string, to: string): string {
  if (from.slice(0, 7) === to.slice(0, 7)) return from === to ? fmtDay(to) : `${parts(from)[2]}-${fmtDay(to)}`;
  return `${fmtDay(from, from.slice(0, 4) !== to.slice(0, 4))} to ${fmtDay(to)}`;
}

export function periodLabel(from: string | null, to: string | null): string {
  if (!from) return to ? `Until ${fmtDay(to)}` : "All time";
  if (!to) return `From ${fmtDay(from)}`;
  if (isSingleWeek([from, to])) return `Week ${isoWeek(from).week}, ${spanText(from, to)}`;
  const months = wholeMonths([from, to]);
  if (!months) return spanText(from, to);
  const [a, b] = [parts(from), parts(to)];
  if (months === 1) return `${MONTHS[a[1] - 1]} ${a[0]}`;
  return `${MONTHS[a[1] - 1]}${a[0] !== b[0] ? ` ${a[0]}` : ""} to ${MONTHS[b[1] - 1]} ${b[0]}`;
}

function yearBack(day: string): string {
  const year = String(parts(day)[0] - 1).padStart(4, "0");
  return day.endsWith("-02-29") ? `${year}-02-28` : year + day.slice(4);
}

/** The window that a period is compared with. "prev": whole months with as many before them; a financial
 * year, or one past its first quarter, with the year before to the same date; less than a week with the
 * same weekdays a week earlier; else as many days before. "yoy": 364 days back up to 92 days, else a year. */
export function comparison(span: Span, compare: Compare, fyStartMonth: number): Span | null {
  if (compare === "none") return null;
  const [from, to] = span;
  const days = spanDays(span);
  if (compare === "yoy") {
    return days <= YOY_SHIFT_MAX_DAYS ? [addDays(from, -YOY_SHIFT), addDays(to, -YOY_SHIFT)] : [yearBack(from), yearBack(to)];
  }
  if (days < WEEK_DAYS) return [addDays(from, -WEEK_DAYS), addDays(to, -WEEK_DAYS)];
  const nextYear = monthStart(from, 12);
  if (parts(from)[1] === fyStartMonth && from.endsWith("-01") && monthStart(from, FY_MIN_MONTHS) <= to && to < nextYear) {
    const whole = to === addDays(nextYear, -1);  // its end may be 29 February
    return [yearBack(from), whole ? addDays(from, -1) : yearBack(to)];
  }
  const months = wholeMonths(span);
  return [months ? monthStart(from, -months) : addDays(from, -days), addDays(from, -1)];
}

export function granularity(span: Span): Grain {
  const days = spanDays(span);
  return days <= DAY_MAX_DAYS ? "day" : days <= WEEK_MAX_DAYS ? "week" : "month";
}

/** Every point that touches the span; the first and the last may reach beyond it. */
export function buckets([from, to]: Span, grain: Grain): Bucket[] {
  const found: Bucket[] = [];
  let start = grain === "week" ? monday(from) : grain === "month" ? monthStart(from) : from;
  while (start <= to) {
    const next = grain === "month" ? monthStart(start, 1) : addDays(start, grain === "week" ? WEEK_DAYS : 1);
    const [year, month, date] = parts(start);
    const label = grain === "month" ? `${MONTHS[month - 1]} ${year}` : grain === "week" ? `${date} ${MONTHS[month - 1]}` : `${WEEKDAYS[weekday(start)].slice(0, 3)} ${date}`;
    found.push({ key: grain === "month" ? start.slice(0, 7) : start, label, start, end: addDays(next, -1) });
    start = next;
  }
  return found;
}
