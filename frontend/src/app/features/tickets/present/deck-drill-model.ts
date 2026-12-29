// Pure drill logic for the Present deck: what a bar drills into, the requests, and the header figures.
import { Granularity, Insight, InsightQuery, Period, RankRow, RowQuery, SeriesPoint, TicketFilters } from '../models';
import { daysBetween, formatDay, parseIso, toIso } from '../state/period';
import { teamView } from './deck-model';

/** Rank dimensions a bar can drill into, plus a volume bucket (a slice of the period). */
export type RankDim = 'topic' | 'family' | 'application' | 'team';
export type DrillDim = RankDim | 'bucket';
/** Insight ranking lists a drill can break down by. */
export type BreakdownKey = 'topics' | 'families' | 'applications' | 'teams';

export interface DrillTarget {
  dim: DrillDim;
  label: string;
  from?: string; // bucket drills only: the bucket's dates, clamped to the period
  to?: string;
}

export interface DrillHeader {
  kicker: string;
  title: string; // the drilled label; a bucket names its dates and says when it is partial
  count: number | null;
  share: number | null; // % of shareOf
  shareOf: string; // 'all tickets' | 'assigned tickets'
  delta: number | null;
  deltaPct: number | null;
  rank: number | null;
  of: number;
  noun: string; // what is ranked: 'topics', 'days', ...
  rankText: string | null; // '2nd of 36 topics', '26th busiest of 27 weeks'
}

export interface DrillTrend {
  caption: string;
  points: SeriesPoint[];
}

export const SAMPLE_LIMIT = 6;

const LIST: Record<RankDim, BreakdownKey> = {
  topic: 'topics',
  family: 'families',
  application: 'applications',
  team: 'teams',
};

const KICKER: Record<DrillDim, string> = {
  topic: 'Topic',
  family: 'Topic family',
  application: 'Application',
  team: 'Team',
  bucket: 'Period',
};

const BUCKET: Record<Granularity, { kicker: string; noun: string; caption: string }> = {
  day: { kicker: 'Day', noun: 'days', caption: 'By day' },
  week: { kicker: 'Week', noun: 'weeks', caption: 'By week' },
  month: { kicker: 'Month', noun: 'months', caption: 'By month' },
};

/** Breakdown preference per drill: the other dimensions, best first. */
const BREAKDOWNS: Record<DrillDim, BreakdownKey[]> = {
  topic: ['applications', 'teams', 'families'],
  family: ['topics', 'applications', 'teams'],
  application: ['topics', 'teams', 'families'],
  team: ['topics', 'applications', 'families'],
  bucket: ['topics', 'applications', 'teams'],
};

/** The Explore filter that narrows to a rank target; none for a bucket. */
function filtersFor(t: DrillTarget): TicketFilters {
  return t.dim === 'bucket' ? {} : { [t.dim]: t.label };
}

function datesFor(base: InsightQuery, t: DrillTarget): { date_from: string; date_to: string } {
  return { date_from: t.from ?? base.date_from, date_to: t.to ?? base.date_to };
}

export function drillQuery(base: InsightQuery, t: DrillTarget): InsightQuery {
  return { ...base, ...datesFor(base, t), ...filtersFor(t) };
}

/** Most recent tickets for the target; the deck never shows callers. */
export function samplesQuery(base: InsightQuery, t: DrillTarget): RowQuery {
  return {
    scope: base.scope,
    ...datesFor(base, t),
    ...filtersFor(t),
    q: '',
    sort: '-opened',
    page: 1,
    limit: SAMPLE_LIMIT,
  };
}

function lastDayOfMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return toIso(new Date(y, m, 0));
}

function bucketEnd(start: string, g: Granularity): string {
  if (g === 'day') return start;
  if (g === 'month') return lastDayOfMonth(start);
  const d = parseIso(start);
  return toIso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6));
}

/** The drill target for a volume column: the bucket's dates clamped to the period. */
export function bucketTarget(p: SeriesPoint, period: Period): DrillTarget {
  const start = p.key.length === 7 ? `${p.key}-01` : p.key;
  const end = bucketEnd(start, period.granularity);
  const from = period.date_from && start < period.date_from ? period.date_from : start;
  const to = period.date_to && end > period.date_to ? period.date_to : end;
  return { dim: 'bucket', label: p.label, from, to };
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** 1st, 2nd, 3rd, 4th, 11th, 22nd. */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** '6 to 12 Jul', '28 Sep to 4 Oct', '7 Jul'. */
function span(from: string, to: string): string {
  if (from === to) return formatDay(from, false);
  const a = parseIso(from);
  const b = parseIso(to);
  return a.getMonth() === b.getMonth() ? `${a.getDate()} to ${formatDay(to, false)}` : `${formatDay(from, false)} to ${formatDay(to, false)}`;
}

/** A week or month drill names its dates; a bucket cut by the period or the data says how many days it holds. */
function bucketTitle(t: DrillTarget, p: SeriesPoint | null, g: Granularity): string {
  if (g === 'day' || !t.from || !t.to) return t.label;
  const start = p ? (p.key.length === 7 ? `${p.key}-01` : p.key) : t.from;
  const full = daysBetween(parseIso(start), parseIso(bucketEnd(start, g))) + 1;
  const days = daysBetween(parseIso(t.from), parseIso(t.to)) + 1;
  const partial = days < full || !!p?.partial || !!p?.gap;
  const dates = g === 'week' || partial ? span(t.from, t.to) : t.label;
  return partial ? `${dates}, ${days} ${days === 1 ? 'day' : 'days'}, partial ${g}` : dates;
}

function bucketHeader(i: Insight, t: DrillTarget): DrillHeader {
  const names = BUCKET[i.period.granularity];
  const ranked = [...i.series].sort((a, b) => b.total - a.total);
  const p = i.series.find((s) => s.label === t.label) ?? null;
  const total = i.totals.total;
  const delta = p && p.prev !== null ? p.total - p.prev : null;
  const rank = p ? ranked.indexOf(p) + 1 : null;
  return {
    kicker: names.kicker,
    title: bucketTitle(t, p, i.period.granularity),
    count: p?.total ?? null,
    share: p && total > 0 ? round1((p.total / total) * 100) : null,
    shareOf: 'all tickets',
    delta,
    deltaPct: p && p.prev ? round1(((p.total - p.prev) / p.prev) * 100) : null,
    rank,
    of: i.series.length,
    noun: names.noun,
    rankText: rank === null || i.series.length < 2 ? null : `${ordinal(rank)} busiest of ${i.series.length} ${names.noun}`,
  };
}

/** Header figures for a drill, read from the slide's own insight so they match the bar that was clicked. */
export function drillHeader(i: Insight, t: DrillTarget): DrillHeader {
  if (t.dim === 'bucket') return bucketHeader(i, t);
  const key = LIST[t.dim];
  // team shares are of the tickets that have a team, as on the Teams slide
  const rows: RankRow[] = t.dim === 'team' ? teamView(i).rows : i[key];
  const index = rows.findIndex((r) => r.label === t.label);
  const row = index >= 0 ? rows[index] : null;
  return {
    kicker: KICKER[t.dim],
    title: t.label,
    count: row?.count ?? null,
    share: row?.share ?? null,
    shareOf: t.dim === 'team' ? 'assigned tickets' : 'all tickets',
    delta: row?.delta ?? null,
    deltaPct: row?.delta_pct ?? null,
    rank: row ? index + 1 : null,
    of: rows.length,
    noun: key,
    rankText: row && rows.length > 1 ? `${ordinal(index + 1)} of ${rows.length} ${key}` : null,
  };
}

/** Two breakdowns for the drilled slice; teams only when more than one team shows up. */
export function breakdownDims(dim: DrillDim, drilled: Insight): BreakdownKey[] {
  return BREAKDOWNS[dim].filter((k) => k !== 'teams' || drilled.teams.length > 1).slice(0, 2);
}

/** The mini trend: the period's own buckets, or the trailing weekly spark when buckets are days. */
export function drillTrend(drilled: Insight, dim: DrillDim): DrillTrend {
  const g = drilled.period.granularity;
  const useSeries = g !== 'day' || (dim === 'bucket' && drilled.series.length > 1);
  if (useSeries) return { caption: BUCKET[g].caption, points: drilled.series };
  const points = drilled.spark.map(
    (s): SeriesPoint => ({
      key: s.key,
      label: formatDay(s.key, false),
      total: s.total,
      issues: s.issues,
      enquiries: s.enquiries,
      prev: null,
      partial: false,
      gap: false,
      median_resolution_hours: null,
    }),
  );
  return { caption: `Last ${points.length} weeks`, points };
}

/** '10 Jul, 23:30' straight from the naive local timestamp, so late-evening tickets keep their day. */
export function sampleDate(opened: string | null): string {
  if (!opened) return '-';
  const time = opened.slice(11, 16);
  const day = formatDay(opened.slice(0, 10), false);
  return time ? `${day}, ${time}` : day;
}
