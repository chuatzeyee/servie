// Coverage rules shared by every Ticket Analyser surface (Brief, Trends, Reports), so they warn alike.
import { Dataset, Insight, Scope, Sources } from '../models';
import { addDays, formatDay, parseIso, toIso } from './period';

export const DATASET_NOUN: Record<Dataset, string> = { interaction: 'walk-up', incident: 'incident' };
export const DATASET_ORDER: readonly Dataset[] = ['incident', 'interaction'];

const FRIDAY = 5;
const SATURDAY = 6;

/**
 * The last day a dataset's uploads account for (backend `ticket_store.accounted_through`): a walk-up
 * counter is taken to close at weekends, so walk-ups ending on a Friday (or Saturday) cover through that Sunday. Incidents never extend (alerts
 * arrive around the clock) and weekdays are never assumed. Judge coverage and staleness on this; show the raw `last` to people.
 */
export function accountedThrough(ds: Dataset, last: string | null): string | null {
  if (!last || ds !== 'interaction') return last;
  const day = parseIso(last.slice(0, 10));
  const weekday = day.getDay();
  if (weekday !== FRIDAY && weekday !== SATURDAY) return last;
  return toIso(addDays(day, 7 - weekday));
}

/**
 * The last day an up-to-date export can cover for a period: its end, but never later than yesterday, because
 * an export pulled today never covers today (the backend's stale finding uses the same one-day grace).
 * Without `today` the period end is used as is. Null for an open-ended period.
 */
export function expectedThrough(dateTo: string | null, today?: Date): string | null {
  if (!dateTo || !today) return dateTo;
  const yesterday = toIso(addDays(today, -1));
  return yesterday < dateTo ? yesterday : dateTo;
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "7-8 Jul", "28 Jun to 3 Jul", or with the year "29 Dec 2025 to 6 Jan 2026" / "2-10 Mar 2026". */
function daySpan(from: string, to: string, withYear: boolean): string {
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const start = sameMonth ? `${parseIso(from).getDate()}` : formatDay(from, withYear && from.slice(0, 4) !== to.slice(0, 4));
  return `${start}${sameMonth ? '-' : ' to '}${formatDay(to, withYear)}`;
}

/** Dates need their year when the period crosses a year boundary or is open-ended. */
function spansYears(from: string | null, to: string | null): boolean {
  return !from || !to || from.slice(0, 4) !== to.slice(0, 4);
}

/**
 * Coverage warnings for the period: datasets in scope that end early or were never uploaded, and open gaps
 * (the same gaps Settings › Data sources lists: both come from the backend's one gap rule).
 * Pass `today` so a current export is not flagged for a period ending today (see `expectedThrough`);
 * Dates carry the year when the period crosses years (or `withYear` forces it).
 */
export function coverageFlags(ins: Insight, scope: Scope, today?: Date, withYear?: boolean): string[] {
  const { data_through: through, gaps } = ins.period;
  const years = withYear ?? spansYears(ins.period.date_from, ins.period.date_to);
  const expected = expectedThrough(ins.period.date_to, today);
  const inScope = DATASET_ORDER.filter((ds) => scope === '' || scope === ds);
  const ends = inScope.flatMap((ds) => {
    const last = through[ds];
    if (!last) return [`No ${DATASET_NOUN[ds]} data uploaded`];
    return expected && accountedThrough(ds, last)! < expected ? [`${capitalise(DATASET_NOUN[ds])} data ends ${formatDay(last, years)}`] : [];
  });
  const open = gaps
    .filter((g) => !g.acknowledged && inScope.includes(g.dataset))
    .map((g) => `Gap in ${DATASET_NOUN[g.dataset]} data ${daySpan(g.from, g.to, years)}`);
  return [...ends, ...open];
}

/**
 * Datasets in scope whose uploads begin after the comparison window does, so the comparison lacks them:
 * "No walk-up data before 5 Jan 2026 to compare". Brief findings already compare like for like (backend
 * `_comparable`); this explains the KPI deltas, which count every dataset.
 */
export function comparisonFlags(ins: Insight, scope: Scope, sources: Sources | null): string[] {
  const { prev_from: prevFrom, date_to: to } = ins.period;
  if (!prevFrom || !sources) return [];
  return DATASET_ORDER.filter((ds) => scope === '' || scope === ds).flatMap((ds) => {
    const first = sources.datasets.find((d) => d.dataset === ds)?.first?.slice(0, 10);
    const lacks = first && first > prevFrom && (!to || first <= to);
    return lacks ? [`No ${DATASET_NOUN[ds]} data before ${formatDay(first)} to compare`] : [];
  });
}
