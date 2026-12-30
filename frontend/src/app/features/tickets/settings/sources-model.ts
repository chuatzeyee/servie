// Pure helpers for Settings > Data sources: coverage spans, timeline geometry and copy.
import { Dataset, Gap, SourceBatch, SourceDataset } from '../models';
import { addDays, daysBetween, formatDay, parseIso, toIso } from '../state/period';
import { fmtInt } from '../ui/chart-math';

export interface DateSpan {
  from: string;
  to: string;
}

/** The timeline's x domain: first day of the first month to first day of the month after the last. */
export interface TimelineDomain {
  from: string;
  to: string;
}

export interface MonthTick {
  iso: string;
  month: string;
  year: number;
  yearStart: boolean;
}

export const DATASET_LABEL: Readonly<Record<Dataset, string>> = {
  interaction: 'Walk-ups',
  incident: 'Incidents',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const EMPTY_MONTHS = 12;

const monthStart = (d: Date, offset = 0): Date => new Date(d.getFullYear(), d.getMonth() + offset, 1);

/** Days with data between `first` and `last`, minus the coverage gaps. */
export function coveredSpans(ds: SourceDataset): DateSpan[] {
  if (!ds.first || !ds.last) return [];
  const gaps = [...ds.gaps].sort((a, b) => a.from.localeCompare(b.from));
  const spans: DateSpan[] = [];
  let cursor = ds.first;
  for (const g of gaps) {
    const before = toIso(addDays(parseIso(g.from), -1));
    if (before >= cursor) spans.push({ from: cursor, to: before });
    cursor = toIso(addDays(parseIso(g.to), 1));
  }
  if (cursor <= ds.last) spans.push({ from: cursor, to: ds.last });
  return spans;
}

/** From the first month with data to the end of the current month (12 months when nothing is uploaded). */
export function timelineDomain(datasets: SourceDataset[], today: Date): TimelineDomain {
  const firsts = datasets.map((d) => d.first).filter((d): d is string => !!d).sort();
  const lasts = datasets.map((d) => d.last).filter((d): d is string => !!d).sort();
  const end = [toIso(today), ...lasts].sort().at(-1) ?? toIso(today);
  const to = monthStart(parseIso(end), 1);
  const from = firsts.length ? monthStart(parseIso(firsts[0])) : monthStart(to, -EMPTY_MONTHS);
  return { from: toIso(from), to: toIso(to) };
}

/** x position of a day on a `width`-wide axis. */
export function xOf(iso: string, domain: TimelineDomain, width: number): number {
  const total = daysBetween(parseIso(domain.from), parseIso(domain.to));
  if (total <= 0) return 0;
  return (daysBetween(parseIso(domain.from), parseIso(iso)) / total) * width;
}

/** One tick per month start, both ends included. */
export function monthTicks(domain: TimelineDomain): MonthTick[] {
  const ticks: MonthTick[] = [];
  for (let d = parseIso(domain.from); toIso(d) <= domain.to; d = monthStart(d, 1)) {
    ticks.push({ iso: toIso(d), month: MONTHS[d.getMonth()], year: d.getFullYear(), yearStart: d.getMonth() === 0 });
  }
  return ticks;
}

/** '5 Jan to 10 Jul 2026', '19 Apr 2023 to 13 Jul 2026', '13-16 Jul 2026' or '10 Jul 2026'. */
export function spanText(from: string | null, to: string | null): string {
  if (!from || !to) return 'No dated tickets';
  if (from === to) return formatDay(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))}-${formatDay(to)}`;
  return `${formatDay(from, from.slice(0, 4) !== to.slice(0, 4))} to ${formatDay(to)}`;
}

export function gapDays(gap: Pick<Gap, 'from' | 'to'>): number {
  return daysBetween(parseIso(gap.from), parseIso(gap.to)) + 1;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtInt(n)} ${n === 1 ? one : many}`;
}

/** Impact text for the delete confirmation. */
export function deleteImpact(batch: SourceBatch): string {
  const where =
    batch.first_opened && batch.last_opened ? spanText(batch.first_opened, batch.last_opened) : 'this file';
  return `Deletes ${plural(batch.row_count, 'ticket')} from ${where} for good, unless another upload has them too.`;
}
