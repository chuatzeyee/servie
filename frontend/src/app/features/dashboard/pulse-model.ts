// Pure view-model helpers for the tickets-first Home: which week, what to say about it, where its links go.
import { Params } from '@angular/router';
import { Insight, Scope, Sources, TicketFilters } from '../tickets/models';
import { accountedThrough, coverageFlags } from '../tickets/state/coverage';
import { DateRange, addDays, formatDay, isoWeek, latestCompleteWeek, mondayOf, parseIso, toIso } from '../tickets/state/period';
import { ViewState, fromQueryParams, sharedView, toQueryParams } from '../tickets/state/view-state';

export type HeroState = 'loading' | 'error' | 'nodata' | 'empty' | 'ready';

export interface ScopeCounts {
  all: number | null;
  interaction: number | null;
  incident: number | null;
}

export const NO_COUNTS: ScopeCounts = { all: null, interaction: null, incident: null };

/**
 * Last day the scope's uploads account for; for All, the freshest dataset.
 * Mirrors the Ticket Analyser store's rule so Home and the Brief open on the same week.
 */
export function dataThroughFor(sources: Sources | null, scope: Scope): string | null {
  const lasts = (sources?.datasets ?? [])
    .filter((d) => scope === '' || d.dataset === scope)
    .map((d) => accountedThrough(d.dataset, d.last?.slice(0, 10) ?? null) ?? '')
    .filter((d) => d !== '')
    .sort();
  return lasts.at(-1) ?? null;
}

/** The week Home shows: the Brief's default period (latest complete week the data covers). */
export function homeWeek(today: Date, sources: Sources | null): DateRange {
  return latestCompleteWeek(today, dataThroughFor(sources, ''));
}

/** True when nothing has ever been uploaded. */
export function hasNoData(sources: Sources | null): boolean {
  return !!sources && sources.datasets.every((d) => !d.rows);
}

/** 'Last week' when the week is the one just gone, else 'Latest complete week'. */
export function eyebrow(week: DateRange, today: Date): string {
  return week.to === toIso(addDays(mondayOf(today), -1)) ? 'Last week' : 'Latest complete week';
}

/** 'Week 39' for the week starting `from`. */
export function weekName(from: string): string {
  return `Week ${isoWeek(parseIso(from)).week}`;
}

/** Smallest comparison base worth a percentage (the API's DELTA_MIN_BASE); below it only the count change shows. */
export const DELTA_MIN_BASE = 20;

/** Change versus the comparison, as the delta chip wants it, for figures the API has no delta for. */
export function change(cur: number, prev: number | null | undefined): { pct: number | null; abs: number | null } {
  if (prev === null || prev === undefined || prev === 0) return { pct: null, abs: null };
  const abs = cur - prev;
  return { pct: prev >= DELTA_MIN_BASE ? Math.round((abs / prev) * 1000) / 10 : null, abs };
}

/**
 * The stale-data notice: coverage flags for the week, or why an older week is shown.
 * '' when the week is complete and current.
 */
export function staleNotice(ins: Insight | null, scope: Scope, week: DateRange, today: Date): string {
  const flags = ins ? coverageFlags(ins, scope, today, false) : [];
  const name = weekName(week.from);
  if (flags.length) return `${flags.join('. ')}, so ${name} is incomplete.`;
  if (eyebrow(week, today) !== 'Last week') {
    return `Last week's tickets aren't uploaded yet, so you're seeing ${name}, which ended ${formatDay(week.to, false)}.`;
  }
  return '';
}

/** The Ticket Analyser view for the week (the Brief's default compare and noise). With no preset to resolve, the year's month (1) plays no part. */
export function weekView(week: DateRange, scope: Scope): ViewState {
  return { ...fromQueryParams({}, new Date(), null, 1), scope, from: week.from, to: week.to };
}

export interface HomeLinks {
  present: Params;
  brief: Params;
  report: Params;
  upload: Params;
  explore: Params;
}

/** Query params for every Home action, so each lands on exactly the week Home shows. */
export function homeLinks(week: DateRange, scope: Scope): HomeLinks {
  const shared = toQueryParams(sharedView(weekView(week, scope)));
  return {
    present: { ...shared, returnUrl: '/dashboard' },
    brief: shared,
    report: { from: week.from, to: week.to },
    upload: { section: 'sources' },
    explore: shared,
  };
}

/** Explore narrowed to `filters` for the week. */
export function exploreParams(week: DateRange, scope: Scope, filters: TicketFilters): Params {
  return toQueryParams({ ...sharedView(weekView(week, scope)), filters });
}

/** The Brief for one day or week of the shown period. */
export function briefParams(range: DateRange, scope: Scope): Params {
  return toQueryParams(sharedView(weekView(range, scope)));
}

/** A Mon-Sun week from its Monday key. */
export function weekOf(monday: string): DateRange {
  return { from: monday, to: toIso(addDays(parseIso(monday), 6)) };
}
