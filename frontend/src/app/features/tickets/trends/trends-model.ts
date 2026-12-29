// Pure view-model helpers for the Trends view: volume lines, topic trend badges, mix series, short ranges.
import { bucketRange } from '../brief/brief-model';
import { accountedThrough, expectedThrough } from '../state/coverage';
import { Compare, Dataset, Granularity, Insight, InsightQuery, Scope, SeriesPoint, Sources, TopicSeries } from '../models';
import { DateRange, PresetKey, addDays, formatDay, parseIso, presets, rangeDays, rangeLabel, resolvePreset, toIso } from '../state/period';
import { fmtInt, mean } from '../ui/chart-math';
import { DATASET_LABEL } from '../ui/freshness-chip.component';
import { LineSeries } from '../ui/line-chart.component';

export type Trend = 'rising' | 'falling' | 'steady';

export interface TrendBadge {
  trend: Trend;
  pct: number | null; // last third vs first third; null when the first third is empty
}

export interface TopicTrend {
  label: string;
  total: number; // every bucket in the period
  values: number[]; // complete buckets only (what the sparkline and badge read)
  badge: TrendBadge;
}

export interface ChannelSplit {
  walkups: (number | null)[];
  incidents: (number | null)[];
}

/** First and last day with data. */
export interface DataSpan {
  first: string;
  last: string;
}

/** Data span per dataset; null when the dataset was never uploaded. */
export type Coverage = Record<Dataset, DataSpan | null>;

export type ChannelStatus = 'hidden' | 'loading' | 'error' | 'ready';

/** The headline change; pct and abs are null, with a caveat, when the two periods are not like for like. */
export interface VolumeSummary {
  pct: number | null;
  abs: number | null;
  against: string;
  caveat: string;
  prev: number | null; // the comparison's tickets
  prevRange: string; // '4 Mar to 29 Dec 2025'
  through: string; // when the change leaves out the last days: 'Change through 29 Oct: 1,200 vs 1,000'
}

export interface RangeOption {
  label: string;
  range: DateRange;
}

export interface QuickRange {
  key: PresetKey;
  label: string;
  range: DateRange;
}

/** Below this many days a period is too short to show a trend. */
export const SHORT_RANGE_DAYS = 56;
/** A topic is rising or falling when its mean moves by at least this percentage... */
export const TREND_PCT = 20;
/** ...and by at least this many tickets per bucket. */
export const TREND_MIN_CHANGE = 1;
const ROLLING_WINDOW = 3;
const QUICK_KEYS: readonly PresetKey[] = ['last-12m', 'fy', 'ytd', 'all'];

export const UNIT: Record<Granularity, string> = { day: 'day', week: 'week', month: 'month' };
const COMPARE_NAME: Record<Compare, string> = { yoy: 'Same period last year', prev: 'Previous period', none: '' };
const AGAINST: Record<Compare, string> = { yoy: 'vs same period last year', prev: 'vs previous period', none: '' };
const PERIOD_PHRASE: Partial<Record<PresetKey, string>> = {
  ytd: 'this year to date', fy: 'this financial year to date', 'last-fy': 'last financial year', 'last-12m': 'in the last 12 months',
  qtd: 'this quarter to date', 'last-month': 'last month', all: 'of all time',
};
const COMPARED_WITH: Record<Compare, string> = { yoy: 'last year', prev: 'the previous period', none: '' };
const DATASETS = Object.keys(DATASET_LABEL) as Dataset[];
/** A bucket's whole span: brief's bucketRange with nothing to clip to. */
const OPEN: { date_from: null; date_to: null } = { date_from: null, date_to: null };

const noun = (ds: Dataset): string => DATASET_LABEL[ds].toLowerCase();
const inScope = (scope: Scope): Dataset[] => DATASETS.filter((ds) => scope === '' || scope === ds);
const sentence = (parts: string[]): string =>
  parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '');

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Trailing mean over `window` buckets; null until the window is full or while it holds a gap. */
export function rollingMean(values: (number | null)[], window = ROLLING_WINDOW): (number | null)[] {
  return values.map((_, i) => {
    if (i < window - 1) return null;
    const slice = values.slice(i - window + 1, i + 1);
    return slice.every((v): v is number => v !== null) ? round1(mean(slice)) : null;
  });
}

/** Complete buckets stay on the main line; incomplete ones move to a bridge line joined to their neighbours. */
export function splitIncomplete(
  values: (number | null)[],
  incomplete: boolean[],
): { complete: (number | null)[]; incomplete: (number | null)[] } {
  const near = (i: number): boolean => !!(incomplete[i - 1] || incomplete[i] || incomplete[i + 1]);
  return {
    complete: values.map((v, i) => (incomplete[i] ? null : v)),
    incomplete: values.map((v, i) => (near(i) ? v : null)),
  };
}

export const isIncomplete = (p: SeriesPoint): boolean => p.partial || p.gap;

/**
 * Index window [start, end) without the incomplete or data-less buckets at either edge
 * (all buckets if none is complete).
 */
export function completeWindow(
  series: SeriesPoint[],
  granularity: Granularity,
  span: DataSpan | null,
): { start: number; end: number } {
  const ok = (p: SeriesPoint): boolean => !isIncomplete(p) && !noData(p, granularity, span);
  const start = series.findIndex(ok);
  if (start < 0) return { start: 0, end: series.length };
  const lastComplete = series.length - 1 - [...series].reverse().findIndex(ok);
  return { start, end: lastComplete + 1 };
}

/** Rising/falling by the mean of the last third of the buckets against the first third. */
export function trendBadge(values: number[]): TrendBadge {
  if (values.length < 3) return { trend: 'steady', pct: null };
  const k = Math.floor(values.length / 3);
  const first = mean(values.slice(0, k));
  const last = mean(values.slice(-k));
  const change = last - first;
  const pct = first > 0 ? round1((change / first) * 100) : null;
  const big = Math.abs(change) >= TREND_MIN_CHANGE && (pct === null || Math.abs(pct) >= TREND_PCT);
  return { trend: big ? (change > 0 ? 'rising' : 'falling') : 'steady', pct };
}

/** Small-multiple data per topic: period total, complete-bucket values and the trend badge. */
export function topicTrends(
  topics: TopicSeries[],
  series: SeriesPoint[],
  granularity: Granularity,
  span: DataSpan | null,
): TopicTrend[] {
  const { start, end } = completeWindow(series, granularity, span);
  return topics.map((t) => {
    const values = t.points.slice(start, end);
    return { label: t.label, total: t.points.reduce((s, v) => s + v, 0), values, badge: trendBadge(values) };
  });
}

/** Issues as a percentage of tickets per complete bucket; null for empty or incomplete buckets. */
export function issueShare(series: SeriesPoint[]): (number | null)[] {
  return series.map((p) => (p.total > 0 && !isIncomplete(p) ? round1((p.issues / p.total) * 100) : null));
}

/**
 * Walk-ups and incidents per complete bucket. Incidents are the bucket total minus walk-ups. A dataset is blank
 * (null), never zero, for buckets outside its uploaded data, so a missing export never reads as "no tickets".
 */
export function channelSplit(
  series: SeriesPoint[],
  walkups: SeriesPoint[],
  granularity: Granularity,
  coverage: Coverage,
): ChannelSplit {
  const byKey = new Map(walkups.map((p) => [p.key, p.total]));
  const covered = (ds: Dataset, key: string): boolean => {
    const c = coverage[ds];
    const b = bucketRange(key, granularity, OPEN);
    return c !== null && b.to >= c.first && b.from <= c.last;
  };
  const shown = (ds: Dataset, p: SeriesPoint): boolean => !isIncomplete(p) && covered(ds, p.key);
  return {
    walkups: series.map((p) => (shown('interaction', p) ? (byKey.get(p.key) ?? null) : null)),
    incidents: series.map((p) => (shown('incident', p) ? p.total - (byKey.get(p.key) ?? 0) : null)),
  };
}

/** True when the date range lies wholly before the data starts or after it ends. */
function outside(range: DateRange, span: DataSpan | null): boolean {
  return span !== null && (range.from > span.last || range.to < span.first);
}

/** True when the bucket holds no data at all: it lies outside the data span, or is an empty coverage gap. */
export function noData(p: SeriesPoint, granularity: Granularity, span: DataSpan | null): boolean {
  return outside(bucketRange(p.key, granularity, OPEN), span) || (p.gap && p.total === 0);
}

/** The comparison value, or null when the comparison bucket (shifted by `shiftDays`) has no data. */
function prevValue(p: SeriesPoint, granularity: Granularity, span: DataSpan | null, shiftDays: number | null): number | null {
  if (p.prev === null || shiftDays === null) return p.prev;
  const b = bucketRange(p.key, granularity, OPEN);
  const shifted = { from: toIso(addDays(parseIso(b.from), shiftDays)), to: toIso(addDays(parseIso(b.to), shiftDays)) };
  return outside(shifted, span) ? null : p.prev;
}

/**
 * Volume lines: tickets solid (incomplete buckets faded), comparison dashed, rolling average ghost.
 * Buckets with no data, here or in the comparison (`prevShiftDays` away), are blank, never zero.
 */
export function volumeLines(
  series: SeriesPoint[],
  compare: Compare,
  granularity: Granularity,
  span: DataSpan | null,
  prevShiftDays: number | null,
): LineSeries[] {
  const unit = UNIT[granularity];
  const split = splitIncomplete(
    series.map((p) => (noData(p, granularity, span) ? null : p.total)),
    series.map(isIncomplete),
  );
  const prev = series.map((p) => prevValue(p, granularity, span, prevShiftDays));
  const lines: (LineSeries | null)[] = [
    { name: 'Tickets', values: split.complete, style: 'solid', color: 'var(--duty)' },
    split.incomplete.some((v) => v !== null)
      ? { name: `Incomplete ${unit}`, values: split.incomplete, style: 'partial', color: 'var(--duty)' }
      : null,
    compare !== 'none' && prev.some((v) => v !== null)
      ? { name: COMPARE_NAME[compare], values: prev, style: 'dashed', color: 'var(--ink-2)' }
      : null,
    { name: `3-${unit} average`, values: rollingMean(split.complete), style: 'ghost', color: 'var(--ink-3)' },
  ];
  return lines.filter((l): l is LineSeries => l !== null);
}

/** Labels of the buckets matching `pick`, with consecutive buckets joined: "Oct 2025 to Dec 2025 and Aug 2026". */
function runs(series: SeriesPoint[], pick: (p: SeriesPoint) => boolean): { text: string; count: number } {
  const groups = series.reduce<SeriesPoint[][]>((acc, p, i) => {
    if (!pick(p)) return acc;
    const last = acc[acc.length - 1];
    const joins = i > 0 && pick(series[i - 1]) && last;
    return joins ? [...acc.slice(0, -1), [...last, p]] : [...acc, [p]];
  }, []);
  const parts = groups.map((g) => (g.length > 1 ? `${g[0].label} to ${g[g.length - 1].label}` : g[0].label));
  return { text: sentence(parts), count: groups.reduce((n, g) => n + g.length, 0) };
}

/** The period a series was drawn for; buckets reaching past its edges are cut by the period, not the data. */
export interface PeriodEdges {
  date_from: string | null;
  date_to: string | null;
}

function cutByPeriod(p: SeriesPoint, granularity: Granularity, period: PeriodEdges | null): boolean {
  if (!period) return false;
  const b = bucketRange(p.key, granularity, OPEN);
  return (!!period.date_from && b.from < period.date_from) || (!!period.date_to && b.to > period.date_to);
}

/** Why partly covered buckets are partial: "Oct 2025 is cut by the period's start or end and ...". */
function partialReasons(
  series: SeriesPoint[], granularity: Granularity, span: DataSpan | null, period: PeriodEdges | null,
): { text: string; count: number } {
  const partial = (p: SeriesPoint): boolean => isIncomplete(p) && !noData(p, granularity, span);
  const edge = runs(series, (p) => partial(p) && cutByPeriod(p, granularity, period));
  const data = runs(series, (p) => partial(p) && !cutByPeriod(p, granularity, period));
  const verb = (n: number): string => (n === 1 ? 'is' : 'are');
  const text = [
    edge.count ? `${edge.text} ${verb(edge.count)} cut by the period's start or end` : '',
    data.count ? `${data.text} ${verb(data.count)} only partly covered by the data` : '',
  ].filter((t) => t !== '').join(', and ');
  return { text, count: edge.count + data.count };
}

/** Which partly covered buckets the mix charts leave out ('' when none). */
export function mixNote(
  series: SeriesPoint[], granularity: Granularity, span: DataSpan | null, period: PeriodEdges | null = null,
): string {
  const partly = partialReasons(series, granularity, span, period);
  if (!partly.count) return '';
  return `${partly.text}, so the mix charts leave ${partly.count === 1 ? 'it' : 'them'} out.`.replace(/^./, (c) => c.toUpperCase());
}

/** Why some buckets are faded or blank on the volume chart ('' when every bucket is complete). */
export function incompleteNote(
  series: SeriesPoint[], granularity: Granularity, span: DataSpan | null, period: PeriodEdges | null = null,
): string {
  const empty = runs(series, (p) => noData(p, granularity, span));
  const faded = partialReasons(series, granularity, span, period);
  const one = faded.count === 1;
  const fadedText = `Faded: ${faded.text}, so the 3-${UNIT[granularity]} average skips ${one ? 'it' : 'them'}.`;
  return [faded.count ? fadedText : '', empty.count ? `No data yet for ${empty.text}.` : ''].filter((t) => t !== '').join(' ');
}

/** Periods under eight weeks are too short for trends; open-ended ranges are long. */
export function isShortRange(range: DateRange): boolean {
  return !!range.from && !!range.to && rangeDays(range) < SHORT_RANGE_DAYS;
}

/** Long presets to offer from a short range, excluding the one already shown. */
export function quickRanges(today: Date, dataThrough: string | null, current: DateRange, fyMonth: number): QuickRange[] {
  const offered = presets(fyMonth);
  return QUICK_KEYS.flatMap((key) => offered.filter((p) => p.key === key))
    .map((p) => ({ ...p, range: resolvePreset(p.key, today, dataThrough, fyMonth) }))
    .filter(({ range }) => !isShortRange(range) && (range.from !== current.from || range.to !== current.to));
}

/**
 * Why the period and its comparison are not like for like: a dataset in scope ends before the period does
 * (brief's expectedThrough grace, so a period running to today needs data through yesterday only), or starts
 * after the comparison does.
 */
function comparisonCaveat(ins: Insight, scope: Scope, coverage: Coverage, today: Date): string {
  const { date_from, date_to, prev_from, data_through } = ins.period;
  // compared_to: the API already compares only the days every dataset covers
  const trimmed = ins.totals.compared_to !== null;
  const expected = expectedThrough(date_to, today);
  const datasets = inScope(scope);
  const ends = datasets.flatMap((ds) => {
    const last = data_through[ds];
    const missed = !trimmed && last && expected && accountedThrough(ds, last)! < expected && (!prev_from || last >= prev_from);
    return missed ? [`${noun(ds)} after ${formatDay(last)}`] : [];
  });
  const starts = datasets.flatMap((ds) => {
    const first = coverage[ds]?.first;
    const missed = first && prev_from && first > prev_from && (!date_to || first <= date_to);
    return missed ? [`${noun(ds)} before ${formatDay(first)}`] : [];
  });
  return [
    ends.length ? `No ${ends.join(' or ')}, but the comparison is complete.` : '',
    starts.length ? `No ${starts.join(' or ')}, so the comparison lacks them.` : '',
  ]
    .filter((t) => t !== '')
    .join(' ');
}

/**
 * Change in total tickets against the comparison; null when there is none. A small base leaves the API's
 * delta_pct null, and then the count change (totals.delta) shows alone. When the data in scope does not
 * cover both periods alike, the change is withheld and the caveat says why.
 */
export function volumeSummary(ins: Insight, scope: Scope, coverage: Coverage, today: Date): VolumeSummary | null {
  const { total, prev, delta, delta_pct, prev_from, prev_to, compared, compared_to } = ins.totals;
  const compare = ins.period.compare;
  const abs = prev ? (delta?.total ?? total - prev.total) : null;
  if (!prev || compare === 'none' || (delta_pct.total === null && abs === null)) return null;
  const caveat = comparisonCaveat(ins, scope, coverage, today);
  const prevRange = prev_from && prev_to ? rangeLabel({ from: prev_from, to: prev_to }) : '';
  const cut = compared_to && compared !== null && compared !== total;
  const through = cut ? `Change through ${formatDay(compared_to, false)}: ${fmtInt(compared)} vs ${fmtInt(prev.total)} tickets` : '';
  return caveat
    ? { pct: null, abs: null, against: `Not compared with ${COMPARED_WITH[compare]}`, caveat, prev: null, prevRange: '', through: '' }
    : { pct: delta_pct.total, abs, against: AGAINST[compare], caveat: '', prev: prev.total, prevRange, through };
}

/** How the headline names its period: "this year to date" for a preset, else the period's label. */
export function periodPhrase(preset: PresetKey, label: string): string {
  return PERIOD_PHRASE[preset] ?? `in ${label}`;
}

/** Ranges known to hold data, for an empty period: the 12 months to the latest data, then all time. */
export function emptyRanges(dataThrough: string | null, current: DateRange): RangeOption[] {
  if (!dataThrough) return [];
  const last = parseIso(dataThrough);
  const options: RangeOption[] = [
    {
      label: `Show the 12 months to ${formatDay(dataThrough)}`,
      range: { from: toIso(new Date(last.getFullYear(), last.getMonth() - 11, 1)), to: dataThrough },
    },
    { label: 'Show all time', range: { from: '', to: '' } },
  ];
  return options.filter(({ range }) => range.from !== current.from || range.to !== current.to);
}

/** First uploaded day and last accounted day per dataset (walk-ups through Friday cover the weekend). */
export function coverageOf(sources: Sources | null): Coverage {
  const of = (ds: Dataset): Coverage[Dataset] => {
    const d = sources?.datasets.find((x) => x.dataset === ds);
    return d?.first && d.last ? { first: d.first.slice(0, 10), last: accountedThrough(ds, d.last.slice(0, 10))! } : null;
  };
  return { interaction: of('interaction'), incident: of('incident') };
}

/** Data span of the datasets in scope; null when none of them has data. */
export function scopeSpan(coverage: Coverage, scope: Scope): DataSpan | null {
  const spans = inScope(scope)
    .map((ds) => coverage[ds])
    .filter((c): c is DataSpan => c !== null);
  if (!spans.length) return null;
  return {
    first: spans.map((c) => c.first).sort()[0],
    last: spans.map((c) => c.last).sort()[spans.length - 1],
  };
}

/** Why a channel line is missing or starts late in the period ('' when both cover it). */
export function channelNote(coverage: Coverage, from: string | null): string {
  return DATASETS.map((ds) => {
    const c = coverage[ds];
    if (!c) return `No ${noun(ds)} have been uploaded.`;
    if (from && c.first > from) return `No ${noun(ds)} before ${formatDay(c.first)}.`;
    return '';
  })
    .filter((s) => s !== '')
    .join(' ');
}

/** Whether the walk-up split answers the current query at the overview's granularity. */
export function channelStatusOf(
  query: InsightQuery | null,
  loaded: InsightQuery | null,
  data: Insight | null,
  error: string | null,
  granularity: Granularity,
): ChannelStatus {
  if (!query) return 'hidden';
  if (error) return 'error';
  const current = loaded !== null && JSON.stringify(loaded) === JSON.stringify(query);
  return current && data?.period.granularity === granularity ? 'ready' : 'loading';
}
