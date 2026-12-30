// Pure view-model helpers for the Brief: KPI tiles, bucket drill ranges and empty-state copy.
import { Dataset, Granularity, Insight, Normal, RankRow, Scope, TicketFilters } from '../models';
import { Accent, fmt1, fmtInt } from '../ui/chart-math';
import { GoodWhen } from '../ui/delta-chip.component';
import { KpiFormat } from '../ui/kpi-tile.component';
import { DATASET_NOUN, DATASET_ORDER, accountedThrough, expectedThrough } from '../state/coverage';
import { DateRange, addDays, formatDay, parseIso, toIso } from '../state/period';

export interface KpiTile {
  key: string;
  label: string;
  value: number | null;
  format: KpiFormat;
  deltaPct: number | null;
  deltaAbs: number | null;
  /** False for figures with no comparison (median resolve). */
  showDelta: boolean;
  goodWhen: GoodWhen;
  spark: number[];
  hint: string;
  accent: Accent | null;
}

interface Bounds {
  date_from: string | null;
  date_to: string | null;
}

/** Change versus the comparison; null when there is no comparison or it was zero. */
/** Smallest comparison base worth a percentage (the API's DELTA_MIN_BASE); below it only the count change shows. */
const DELTA_MIN_BASE = 20;

/** For figures the API has no delta for (the channel split), with the API's small-base rule. */
function delta(cur: number, prev: number | null | undefined): { pct: number | null; abs: number | null } {
  if (prev === null || prev === undefined || prev === 0) return { pct: null, abs: null };
  const abs = cur - prev;
  return { pct: prev >= DELTA_MIN_BASE ? Math.round((abs / prev) * 1000) / 10 : null, abs };
}

function share(part: number, total: number): string {
  return total > 0 ? `${fmt1(Math.round((part / total) * 1000) / 10)}% of tickets` : '';
}

function normalHint(n: Normal | null): string {
  if (!n) return '';
  const status = n.status === 'within' ? 'Within' : n.status === 'above' ? 'Above' : 'Below';
  return `${status} normal range ${fmtInt(n.p10)}-${fmtInt(n.p90)}`;
}

/** Why a dataset's count cannot be read at face value for this period, or '' when it is fully covered. */
function coverageNote(ins: Insight, ds: Dataset, today?: Date): { note: string; missing: boolean } {
  const through = ins.period.data_through[ds];
  const noun = DATASET_NOUN[ds];
  if (!through) return { note: `No ${noun} data uploaded`, missing: true };
  const expected = expectedThrough(ins.period.date_to, today);
  const accounted = accountedThrough(ds, through)!;
  if (!expected || accounted >= expected) return { note: '', missing: false };
  const from = ins.period.date_from;
  if (from && accounted < from) return { note: `No ${noun} data after ${formatDay(through, false)}`, missing: true };
  return { note: `Data through ${formatDay(through, false)}`, missing: false };
}

function datasetTiles(ins: Insight, today?: Date): KpiTile[] {
  const t = ins.totals;
  const notes = { interaction: coverageNote(ins, 'interaction', today), incident: coverageNote(ins, 'incident', today) };
  const bothCovered = !notes.interaction.note && !notes.incident.note;
  const tile = (ds: Dataset, label: string, accent: Accent): KpiTile => {
    const value = t.by_dataset[ds];
    const missing = notes[ds].missing && value === 0;
    const d = missing ? { pct: null, abs: null } : delta(value, t.prev?.by_dataset[ds]);
    return {
      key: ds, label, value: missing ? null : value, format: 'int', deltaPct: d.pct, deltaAbs: d.abs,
      showDelta: compared(ins),
      goodWhen: 'down', spark: [], accent,
      hint: notes[ds].note || (bothCovered ? share(value, t.total) : ''),
    };
  };
  return [tile('interaction', 'Walk-ups', 'walkup'), tile('incident', 'Incidents', 'incident')];
}

/** False when the view has no comparison period: tiles and rankings drop the change column, not show "n/a". */
export function compared(ins: Insight): boolean {
  return ins.period.compare !== 'none';
}

function resolutionTile(ins: Insight): KpiTile[] {
  const r = ins.resolution;
  if (!r) return [];
  return [{
    key: 'resolution', label: 'Median resolve', value: r.median_hours, format: 'hours', deltaPct: null,
    deltaAbs: null, showDelta: false, goodWhen: 'down', spark: [], accent: null,
    hint: `p90 ${fmt1(r.p90_hours)} h, ${fmtInt(r.count)} resolved`,
  }];
}

/**
 * KPI tiles for the Brief: totals and kind split; datasets when scope is All; median resolve when present.
 * Pass `today` so a period ending today is not read as uncovered (see `expectedThrough`).
 */
export function kpiTiles(ins: Insight, scope: Scope, today?: Date): KpiTile[] {
  const t = ins.totals;
  // The API's count change; with delta_pct null (a small base) the tile shows the count alone.
  const abs = (key: 'total' | 'issues' | 'enquiries'): number | null =>
    t.prev ? (t.delta?.[key] ?? t[key] - t.prev[key]) : null;
  const base = (key: 'total' | 'issues' | 'enquiries', label: string, accent: Accent | null, hint: string): KpiTile => ({
    key, label, value: t[key], format: 'int', deltaPct: t.delta_pct[key],
    deltaAbs: abs(key), showDelta: compared(ins), goodWhen: 'down',
    spark: ins.spark.map((s) => s[key]), hint, accent,
  });
  // Paired for a two-column grid: headline (volume, speed), kind split, channel split.
  return [
    base('total', 'Tickets', null, normalHint(t.normal)),
    ...resolutionTile(ins),
    base('issues', 'Issues', 'issue', share(t.issues, t.total)),
    base('enquiries', 'Enquiries', 'enquiry', share(t.enquiries, t.total)),
    ...(scope === '' ? datasetTiles(ins, today) : []),
  ];
}

function lastOfMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return toIso(new Date(y, m, 0));
}

/** The date range a chart bucket stands for, clipped to the period it was drawn from. */
export function bucketRange(key: string, granularity: Granularity, period: Bounds): DateRange {
  const from = granularity === 'month' ? `${key}-01` : key;
  const to =
    granularity === 'month' ? lastOfMonth(key) : granularity === 'week' ? toIso(addDays(parseIso(key), 6)) : key;
  return {
    from: period.date_from && from < period.date_from ? period.date_from : from,
    to: period.date_to && to > period.date_to ? period.date_to : to,
  };
}

/**
 * "including 4 unclassified, 100 alerts and facilities left out". Unclassified tickets always
 * count in the totals; alerts and facilities (and any excluded topics, named when there are
 * some) count only while they are shown (noise = show), and otherwise leave every figure,
 * which `totals.hidden` reports.
 */
export function contextNote(ins: Insight, excluded = false): string {
  const { context, fallback } = ins.totals.by_class;
  const hidden = ins.totals.hidden ?? 0;
  const what = excluded ? 'alerts, facilities and excluded topics' : 'alerts and facilities';
  const included = [
    fallback > 0 ? `${fmtInt(fallback)} unclassified` : '',
    hidden === 0 && context > 0 ? `${fmtInt(context)} ${what}` : '',
  ].filter(Boolean);
  return [
    included.length ? `including ${included.join(' and ')}` : '',
    hidden > 0 ? `${fmtInt(hidden)} ${what} left out` : '',
  ].filter(Boolean).join(', ');
}

/** The window the totals were actually compared with, or null without a comparison. */
export function comparedRange(ins: Insight): DateRange | null {
  const { prev_from, prev_to } = ins.totals;
  return prev_from && prev_to ? { from: prev_from, to: prev_to } : null;
}

/** Where the data for the scope currently ends, as one sentence. */
export function latestDataText(through: Record<Dataset, string | null>, scope: Scope): string {
  const parts = DATASET_ORDER.filter((ds) => (scope === '' || scope === ds) && through[ds]).map(
    (ds) => `${DATASET_NOUN[ds]} data ends ${formatDay(through[ds] as string)}`,
  );
  if (!parts.length) return scope === '' ? 'Import a file from your ticket system to see your tickets here.' : `No ${DATASET_NOUN[scope]} data yet. Import a file to see it here.`;
  return `Latest ${parts.join('; ')}.`;
}

function spanText(from: string, to: string): string {
  if (from === to) return `on ${formatDay(from, false)}`;
  const a = parseIso(from);
  const b = parseIso(to);
  const sameYear = a.getFullYear() === b.getFullYear();
  if (sameYear && a.getMonth() === b.getMonth()) return `between ${a.getDate()} and ${formatDay(to, false)}`;
  return `between ${formatDay(from, !sameYear)} and ${formatDay(to, !sameYear)}`;
}

/** Title and explanation for a period with no tickets. */
export function emptyCopy(ins: Insight, scope: Scope): { title: string; text: string } {
  const { date_from: from, date_to: to, data_through } = ins.period;
  const title = from && to ? `No tickets ${spanText(from, to)}` : 'No tickets yet';
  return { title, text: latestDataText(data_through, scope) };
}

/** Teams only read as a split of the work when assignment groups cover at least this share of tickets. */
const TEAMS_MIN_COVER = 0.05;

/**
 * Which optional ranking cards apply: Teams when more than one and they cover a meaningful share of tickets
 * (walk-ups carry no assignment group), Departments for incidents when present.
 */
export function optionalRankings(ins: Insight, scope: Scope): { teams: boolean; departments: boolean } {
  const assigned = rankTotal(ins.teams);
  const teams = ins.teams.length > 1 && assigned >= ins.totals.total * TEAMS_MIN_COVER;
  return { teams, departments: scope === 'incident' && ins.departments.length > 0 };
}

/** Rows re-based so each share is of the tickets the rows cover (teams: of assigned tickets, not all). */
export function rebaseShares(rows: RankRow[]): RankRow[] {
  const total = rankTotal(rows);
  return total > 0 ? rows.map((r) => ({ ...r, share: Math.round((r.count / total) * 1000) / 10 })) : rows;
}

/** Tickets across every ranked row (the bar list's tail counts what is not shown). */
export function rankTotal(rows: RankRow[]): number {
  return rows.reduce((s, r) => s + r.count, 0);
}

/** Where a KPI tile leads in Explore: the kind tiles filter by kind, the dataset tiles switch scope. */
export interface TileTarget {
  scope: Scope | null;
  filters: TicketFilters;
}

export function tileTarget(key: string): TileTarget {
  switch (key) {
    case 'issues':
      return { scope: null, filters: { kind: 'Issue' } };
    case 'enquiries':
      return { scope: null, filters: { kind: 'Enquiry' } };
    case 'interaction':
    case 'incident':
      return { scope: key, filters: {} };
    default:
      return { scope: null, filters: {} };
  }
}

export interface GlanceItem {
  kind: 'busiest' | 'topic' | 'application';
  label: string;
  value: string;
}

const BUCKET_NOUN: Record<Granularity, string> = { day: 'day', week: 'week', month: 'month' };

/**
 * Two or three plain facts for a quiet period (few findings): busiest bucket, top topic, top application.
 * They fill the What changed card with something useful instead of empty space.
 */
export function glance(ins: Insight): GlanceItem[] {
  const items: GlanceItem[] = [];
  const busiest = ins.series.reduce<Insight['series'][number] | null>((m, p) => (!m || p.total > m.total ? p : m), null);
  if (busiest && busiest.total > 0 && ins.series.length > 1) {
    const g = ins.period.granularity;
    const when = g === 'week' ? `Week of ${busiest.label}` : busiest.label;
    items.push({ kind: 'busiest', label: `Busiest ${BUCKET_NOUN[g]}`, value: `${when}, ${fmtInt(busiest.total)} tickets` });
  }
  const topic = ins.topics[0];
  if (topic) items.push({ kind: 'topic', label: 'Top topic', value: `${topic.label}, ${fmtInt(topic.count)}` });
  const app = ins.applications[0];
  if (app) items.push({ kind: 'application', label: 'Top application', value: `${app.label}, ${fmtInt(app.count)}` });
  return items;
}
