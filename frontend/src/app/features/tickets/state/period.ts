// Period math for the Ticket Analyser: presets, Mon–Sun week math, labels and stepping.
// All dates are local calendar dates ('YYYY-MM-DD'); '' on both ends means "all time".

export type PresetKey =
  | 'latest-week'
  | 'this-week'
  | 'last-week'
  | 'this-month'
  | 'last-month'
  | 'qtd'
  | 'ytd'
  | 'fy'
  | 'last-fy'
  | 'last-12m'
  | 'all'
  | 'custom';

export interface DateRange {
  from: string;
  to: string;
}

const PRESETS: readonly { key: PresetKey; label: string }[] = [
  { key: 'latest-week', label: 'Latest week with data' },
  { key: 'this-week', label: 'This week' },
  { key: 'last-week', label: 'Last week' },
  { key: 'this-month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'qtd', label: 'Quarter to date' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'fy', label: 'This FY' },
  { key: 'last-fy', label: 'Last FY' },
  { key: 'last-12m', label: 'Last 12 months' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom range' },
];

// presetFor() tie-break order: when two presets resolve to the same dates the
// more specific calendar name wins (e.g. last-week over latest-week).
const MATCH_ORDER: readonly PresetKey[] = [
  'last-week',
  'this-week',
  'latest-week',
  'this-month',
  'last-month',
  'qtd',
  'ytd',
  'fy',
  'last-fy',
  'last-12m',
  'all',
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isFy = (key: PresetKey): boolean => key === 'fy' || key === 'last-fy';
/** The financial year is the calendar year: its presets would repeat the others. */
const isCalendarYear = (fyMonth: number): boolean => fyMonth === 1;

/** The presets to offer. `fyMonth` (1 to 12) is the month the financial year starts, which also names it. */
export function presets(fyMonth: number): { key: PresetKey; label: string }[] {
  const months = `(${MONTHS[fyMonth - 1]} to ${MONTHS[(fyMonth + 10) % 12]})`;
  return PRESETS.filter((p) => !(isFy(p.key) && isCalendarYear(fyMonth))).map((p) => (isFy(p.key) ? { ...p, label: `${p.label} ${months}` } : p));
}

const pad = (n: number): string => String(n).padStart(2, '0');

export function toIso(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The calendar day of an instant in a time zone; this browser's own day when it does not know the zone. */
export function dayIn(timeZone: string, when: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(when);
    const part = (type: 'year' | 'month' | 'day'): string => parts.find((p) => p.type === type)!.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  } catch {
    return toIso(when);
  }
}

/** Local midnight of a 'YYYY-MM-DD' date. */
export function parseIso(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** True for a real calendar date in 'YYYY-MM-DD' form (rejects 2026-02-30). */
export function isIsoDate(s: string): boolean {
  return ISO_DATE.test(s) && toIso(parseIso(s)) === s;
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** Whole calendar days from a to b (DST-safe). */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY_MS);
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function mondayOf(d: Date): Date {
  return addDays(d, -((d.getDay() + 6) % 7));
}

export function isoWeek(d: Date): { year: number; week: number } {
  const thursday = addDays(mondayOf(d), 3);
  const year = thursday.getFullYear();
  return { year, week: Math.floor(daysBetween(new Date(year, 0, 1), thursday) / 7) + 1 };
}

function weekEnding(sunday: Date): DateRange {
  return { from: toIso(addDays(sunday, -6)), to: toIso(sunday) };
}

/**
 * The latest Mon–Sun week that is both over (ends before this week's Monday)
 * and fully covered by data (ends on or before `dataThrough`).
 */
export function latestCompleteWeek(today: Date, dataThrough: string | null): DateRange {
  const lastSunday = addDays(mondayOf(today), -1);
  if (!dataThrough || !isIsoDate(dataThrough)) return weekEnding(lastSunday);
  const through = parseIso(dataThrough);
  if (through >= lastSunday) return weekEnding(lastSunday);
  return weekEnding(through.getDay() === 0 ? through : addDays(mondayOf(through), -1));
}

function span(from: Date, to: Date): DateRange {
  return { from: toIso(from), to: toIso(to) };
}

export function resolvePreset(key: PresetKey, today: Date, dataThrough: string | null, fyMonth: number): DateRange {
  const y = today.getFullYear();
  const m = today.getMonth();
  const fyYear = m >= fyMonth - 1 ? y : y - 1; // the year this financial year started in
  switch (key) {
    case 'this-week':
      return span(mondayOf(today), today);
    case 'last-week':
      return latestCompleteWeek(today, null);
    case 'this-month':
      return span(new Date(y, m, 1), today);
    case 'last-month':
      return span(new Date(y, m - 1, 1), new Date(y, m, 0));
    case 'qtd':
      return span(new Date(y, m - (m % 3), 1), today);
    case 'ytd':
      return span(new Date(y, 0, 1), today);
    case 'fy':
      return span(new Date(fyYear, fyMonth - 1, 1), today);
    case 'last-fy':
      return span(new Date(fyYear - 1, fyMonth - 1, 1), new Date(fyYear, fyMonth - 1, 0));
    case 'last-12m':
      // the 12 complete calendar months before the current one
      return span(new Date(y, m - 12, 1), new Date(y, m, 0));
    case 'all':
      return { from: '', to: '' };
    case 'latest-week':
    case 'custom':
      // 'custom' has no dates of its own; callers open the custom form instead
      return latestCompleteWeek(today, dataThrough);
  }
}

export function presetFor(range: DateRange, today: Date, dataThrough: string | null, fyMonth: number): PresetKey {
  const match = MATCH_ORDER.find((key) => {
    if (isFy(key) && isCalendarYear(fyMonth)) return false; // never one that is not offered
    const r = resolvePreset(key, today, dataThrough, fyMonth);
    return r.from === range.from && r.to === range.to;
  });
  return match ?? 'custom';
}

/** Number of whole calendar months the range spans, or 0 when it is not month-aligned. */
function wholeMonths(from: Date, to: Date): number {
  if (from.getDate() !== 1 || addDays(to, 1).getDate() !== 1) return 0;
  return (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth() + 1;
}

/** Shift a range by its own length: whole months by months, anything else by days. */
export function stepRange(range: DateRange, dir: -1 | 1): DateRange {
  if (!range.from || !range.to) return range;
  const from = parseIso(range.from);
  const to = parseIso(range.to);
  const months = wholeMonths(from, to);
  if (months > 0) {
    const start = from.getMonth() + dir * months;
    return span(new Date(from.getFullYear(), start, 1), new Date(from.getFullYear(), start + months, 0));
  }
  const days = rangeDays(range) * dir;
  return span(addDays(from, days), addDays(to, days));
}

export function rangeDays(range: DateRange): number {
  if (!range.from || !range.to) return 0;
  return daysBetween(parseIso(range.from), parseIso(range.to)) + 1;
}

/** '13 Jul 2026', or '13 Jul' without the year. */
export function formatDay(iso: string, withYear = true): string {
  const d = parseIso(iso);
  const day = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return withYear ? `${day} ${d.getFullYear()}` : day;
}

function spanLabel(a: Date, b: Date): string {
  const sameYear = a.getFullYear() === b.getFullYear();
  if (sameYear && a.getMonth() === b.getMonth()) {
    const days = a.getDate() === b.getDate() ? `${a.getDate()}` : `${a.getDate()}-${b.getDate()}`;
    return `${days} ${MONTHS[a.getMonth()]} ${a.getFullYear()}`;
  }
  return `${formatDay(toIso(a), !sameYear)} to ${formatDay(toIso(b))}`;
}

/** 'Week 28, 6-12 Jul 2026' | 'Jul 2026' | 'Jan to Jul 2026' | 'Oct 2025 to Sep 2026' | '3 Jan to 9 Jul 2026' | 'All time'. */
export function rangeLabel(range: DateRange): string {
  if (!range.from && !range.to) return 'All time';
  if (!range.from) return `Until ${formatDay(range.to)}`;
  if (!range.to) return `From ${formatDay(range.from)}`;
  const a = parseIso(range.from);
  const b = parseIso(range.to);
  if (a.getDay() === 1 && daysBetween(a, b) === 6) return `Week ${isoWeek(a).week}, ${spanLabel(a, b)}`;
  const months = wholeMonths(a, b);
  if (months === 1) return `${MONTHS[a.getMonth()]} ${a.getFullYear()}`;
  if (months > 1) {
    const sameYear = a.getFullYear() === b.getFullYear();
    return `${MONTHS[a.getMonth()]}${sameYear ? '' : ` ${a.getFullYear()}`} to ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  }
  return spanLabel(a, b);
}

/**
 * Display-only form of a period label that breaks only at ', ' and ' to ': spaces inside a date become
 * non-breaking and day-range hyphens become non-breaking hyphens, so '28 Sep to 4 Oct 2026' never
 * strands '2026' or '4' on a line of its own.
 */
export function noWrapLabel(label: string): string {
  return label
    .split(/(, | to )/)
    .map((part) => (part === ', ' || part === ' to ' ? part : part.replace(/ /g, '\u00a0').replace(/-/g, '\u2011')))
    .join('');
}

/** Two-line form for compact controls: 'Week 40' over '28 Sep to 4 Oct 2026'; one line when there is no week. */
export function splitRangeLabel(label: string): { lead: string; detail: string } {
  const i = label.indexOf(', ');
  return i > 0 && label.startsWith('Week ') ? { lead: label.slice(0, i), detail: label.slice(i + 2) } : { lead: label, detail: '' };
}

/** Also of a preset not offered now: an old link to it still opens. */
export function isPresetKey(s: string): s is PresetKey {
  return PRESETS.some((p) => p.key === s);
}
