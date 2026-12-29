// Pure view-model helpers for Home's Glance mode: four tiles, two one-line lists, the day strip and the
// open backlog. Figures come from the store's insight, the two per-channel insights and /facets.
import { Params } from '@angular/router';
import { Dataset, FacetRow, Facets, Insight, Normal, PeriodQuery, RankRow, Scope, Sources } from '../../tickets/models';
import { bucketRange } from '../../tickets/brief/brief-model';
import { DateRange, addDays, formatDay, toIso } from '../../tickets/state/period';
import { fromQueryParams, toQueryParams } from '../../tickets/state/view-state';
import { fmtInt } from '../../tickets/ui/chart-math';
import { briefParams, change, exploreParams, weekName } from '../pulse-model';

export type Tone = 'up' | 'down' | 'flat';
/** One tooltip line: a figure (Plex Mono), a range of two figures, or a plain word such as a date (Inter). */
export interface TipRow {
  label: string;
  value: string;
  /** The upper figure of a range ('90 to 197'). */
  to?: string;
  /** Words, not a figure. */
  text?: boolean;
}

/** Changes are coloured only from this size up (rises --warn, falls --ok), so colour always means "look". */
export const TONE_MIN_PCT = 5;
/** What changed holds at most 4 rows (the API caps movers at 2 risers, 1 new, 1 faller); Top topics matches. */
export const LIST_ROWS = 4;

const rows = (...items: (TipRow | null)[]): TipRow[] => items.filter((r): r is TipRow => r !== null);
const tip = (label: string, value: number): TipRow => ({ label, value: fmtInt(value) });
const rangeTip = (n: Normal): TipRow => ({ label: 'Normal range', value: fmtInt(n.p10), to: fmtInt(n.p90) });

export function signed(n: number): string {
  return n > 0 ? `+${fmtInt(n)}` : n < 0 ? `-${fmtInt(-n)}` : '0';
}

export interface Change {
  text: string;
  tone: Tone;
  /** For the accessible name: 'up 2.4 percent, 13 more than Week 39'; '' without a comparison. */
  spoken: string;
}

/** '+2.4%' (the Brief's figure) or, below the API's minimum base, the count change '+3'. */
export function changeOf(pct: number | null, abs: number | null, prevName: string): Change {
  const count = abs === null ? '' : abs === 0 ? `the same as ${prevName}` : `${fmtInt(Math.abs(abs))} ${abs > 0 ? 'more' : 'fewer'} than ${prevName}`;
  if (pct !== null) {
    const tone: Tone = Math.abs(pct) < TONE_MIN_PCT ? 'flat' : pct > 0 ? 'up' : 'down';
    const dir = pct === 0 ? 'no change' : `${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)} percent`;
    return { text: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`, tone, spoken: [dir, count].filter(Boolean).join(', ') };
  }
  return abs === null ? { text: '', tone: 'flat', spoken: '' } : { text: signed(abs), tone: 'flat', spoken: count };
}

/** 'Above normal' or 'Below normal' only when the week left its normal range; a normal week says nothing. */
export function normalFlag(n: Normal | null | undefined): string {
  return !n || n.status === 'within' ? '' : n.status === 'above' ? 'Above normal' : 'Below normal';
}

const rangeText = (n: Normal): string => `${fmtInt(n.p10)} to ${fmtInt(n.p90)}`;

export interface Spark {
  d: string;
  /** The shown week's point, as a percentage of the height from the top. */
  end: number;
}

const SPARK_W = 100;
const SPARK_H = 36;
const SPARK_PAD = 3;

/** A trend line scaled to the values' own range with 25% headroom below; the tile's figure carries the level. */
export function sparkOf(values: readonly number[]): Spark | null {
  if (values.length < 2) return null;
  const hi = Math.max(...values);
  const lo = Math.max(0, Math.min(...values) - (hi - Math.min(...values)) * 0.25);
  const y = (v: number): number =>
    hi > lo ? SPARK_H - SPARK_PAD - ((v - lo) / (hi - lo)) * (SPARK_H - 2 * SPARK_PAD) : SPARK_H / 2;
  const pts = values.map((v, i) => `${((i * SPARK_W) / (values.length - 1)).toFixed(2)},${y(v).toFixed(2)}`);
  return { d: `M${pts.join(' L')}`, end: Math.round((y(values[values.length - 1]) / SPARK_H) * 1000) / 10 };
}

export interface Tile {
  key: 'total' | Dataset;
  label: string;
  /** null when the channel has no data uploaded for the week. */
  value: number | null;
  change: Change;
  flag: string;
  /** null while the channel's own trend loads. */
  spark: Spark | null;
  color: string;
  tip: TipRow[];
  aria: string;
  params: Params;
}

const prevNameOf = (ins: Insight): string => (ins.totals.prev_from ? weekName(ins.totals.prev_from) : 'the week before');

function tileAria(label: string, value: number, c: Change, n: Normal | null | undefined, target: string): string {
  const head = [`${label}: ${fmtInt(value)}`, c.spoken].filter(Boolean).join(', ');
  return `${head}.${n ? ` Normal range ${rangeText(n)}.` : ''} Open the Brief${target}.`;
}

export function totalTile(ins: Insight, week: DateRange): Tile {
  const t = ins.totals;
  const prevName = prevNameOf(ins);
  const c = t.prev ? changeOf(t.delta_pct.total, t.delta?.total ?? t.total - t.prev.total, prevName) : changeOf(null, null, prevName);
  return {
    key: 'total', label: 'Tickets', value: t.total, change: c, flag: normalFlag(t.normal),
    spark: sparkOf(ins.spark.map((p) => p.total)), color: 'var(--duty)',
    tip: rows(
      tip(weekName(week.from), t.total),
      t.prev ? tip(prevName, t.prev.total) : null,
      t.normal ? rangeTip(t.normal) : null,
      t.hidden > 0 ? tip('Alerts and facilities left out', t.hidden) : null,
    ),
    aria: tileAria('Tickets', t.total, c, t.normal, ''),
    params: briefParams(week, ''),
  };
}

const CHANNEL: Record<Dataset, { label: string; noun: string; color: string }> = {
  interaction: { label: 'Walk-ups', noun: 'walk-ups', color: 'var(--c-walkup)' },
  incident: { label: 'Incidents', noun: 'incidents', color: 'var(--c-incident)' },
};

/** Walk-ups or incidents: the figure from the all-scope insight, the trend and normal range from the channel's own. */
export function channelTile(ins: Insight, ds: Dataset, week: DateRange, own: Insight | null): Tile {
  const t = ins.totals;
  const meta = CHANNEL[ds];
  const prevName = prevNameOf(ins);
  const through = ins.period.data_through[ds];
  const value = !through || through < week.from ? null : t.by_dataset[ds];
  const prev = t.prev?.by_dataset[ds];
  const d = value === null ? { pct: null, abs: null } : change(value, prev);
  const c = changeOf(d.pct, d.abs, prevName);
  const n = own?.totals.normal ?? null;
  return {
    key: ds, label: meta.label, value, change: c, flag: normalFlag(n),
    spark: own ? sparkOf(own.spark.map((p) => p.total)) : null, color: meta.color,
    tip: value === null ? [{ label: 'No data uploaded for', value: weekName(week.from), text: true }] : rows(
      tip(weekName(week.from), value),
      prev !== undefined && t.prev ? tip(prevName, prev) : null,
      n ? rangeTip(n) : null,
    ),
    aria: value === null ? `${meta.label}: no data uploaded for ${weekName(week.from)}. Open the Brief, ${meta.noun}.`
      : tileAria(meta.label, value, c, n, `, ${meta.noun}`),
    params: briefParams(week, ds),
  };
}

// ---- open backlog (tickets still open as of their last upload, alerts and facilities left out) ----

/** State prefixes that are not open work (the API's CLOSED_STATES). */
const CLOSED_STATES = ['closed', 'resolved', 'cancel'];

export function isOpenState(state: string): boolean {
  const s = state.trim().toLowerCase();
  return s !== '' && !CLOSED_STATES.some((p) => s.startsWith(p));
}

const openRows = (f: Facets): FacetRow[] => f.states.filter((r) => isOpenState(r.label));
const openCount = (f: Facets): number => openRows(f).reduce((s, r) => s + r.count, 0);

export interface BacklogFacets {
  interaction: Facets;
  incident: Facets;
  overWeek: Facets;
  overMonth: Facets;
}

export type BacklogQueries = Record<keyof BacklogFacets, PeriodQuery>;

/** Ages count whole days (opened before today minus 7 or 30 days), so each age's last day is one earlier. */
export function backlogQueries(today: Date): BacklogQueries {
  const upTo = (days: number): string => toIso(addDays(today, -days));
  const q = (scope: Scope, to: string): PeriodQuery => ({ scope, date_from: '', date_to: to, noise: 'hide' });
  return { interaction: q('interaction', upTo(0)), incident: q('incident', upTo(0)), overWeek: q('', upTo(8)), overMonth: q('', upTo(31)) };
}

export interface Backlog {
  open: number;
  byDataset: Readonly<Record<Dataset, number>>;
  overWeek: number;
  overMonth: number;
  /** Open states across both channels, most tickets first. */
  states: FacetRow[];
}

export function backlogOf(f: BacklogFacets): Backlog {
  const merged = [...openRows(f.interaction), ...openRows(f.incident)].reduce<Record<string, number>>(
    (acc, r) => ({ ...acc, [r.label]: (acc[r.label] ?? 0) + r.count }), {});
  const byDataset = { interaction: openCount(f.interaction), incident: openCount(f.incident) };
  return {
    open: byDataset.interaction + byDataset.incident, byDataset,
    overWeek: openCount(f.overWeek), overMonth: openCount(f.overMonth),
    states: Object.entries(merged).map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}

/** Explore across all time, oldest first, narrowed to one open state (Explore filters one state at a time).
 * With no preset to resolve, the year's month (1) plays no part. */
export function openStateParams(state: string): Params {
  return toQueryParams({ ...fromQueryParams({}, new Date(), null, 1), scope: '', from: '', to: '', filters: { state }, sort: 'opened' });
}

/** The day of the latest upload ('5 Oct'): ticket states are as of that export. */
export function lastUploadText(sources: Sources | null): string {
  const sets = sources?.datasets ?? [];
  const stamp = Math.max(...sets.map((d) => Date.parse(d.last_upload_at ?? '')).filter(Number.isFinite));
  if (Number.isFinite(stamp)) return formatDay(toIso(new Date(stamp)), false);
  const last = sets.map((d) => d.last ?? '').filter(Boolean).sort().at(-1);
  return last ? formatDay(last, false) : '';
}

export function backlogTip(b: Backlog, lastUpload: string): TipRow[] {
  return rows(
    tip('Incidents', b.byDataset.incident),
    tip('Walk-ups', b.byDataset.interaction),
    tip('Open over a week', b.overWeek),
    tip('Open over a month', b.overMonth),
    lastUpload ? { label: 'Last upload', value: lastUpload, text: true } : null,
  );
}

export function backlogAria(b: Backlog, lastUpload: string): string {
  const old = b.overMonth ? `${fmtInt(b.overMonth)} of them for over a month` : 'none for over a month';
  const asOf = lastUpload ? ` on ${lastUpload}` : '';
  return `Open now: ${fmtInt(b.open)} tickets still open at the last upload${asOf}, ${old}. ` +
    `${fmtInt(b.byDataset.incident)} incidents and ${fmtInt(b.byDataset.interaction)} walk-ups. Show them by state`;
}

// ---- the two lists and the day strip ----

export interface ChangeRow {
  topic: string;
  count: number;
  /** '+14' or '-25' (a figure), or 'New' (a word). */
  text: string;
  /** The change is the word 'New', set in the interface font rather than the figure face. */
  word: boolean;
  tone: 'up' | 'down';
  aria: string;
  params: Params;
}

const MOVERS: ReadonlySet<string> = new Set(['riser', 'new', 'faller']);

/** Risers, the new topic and the faller, each joined to its topic row for the figures. */
export function changeRows(ins: Insight, week: DateRange): ChangeRow[] {
  const prevName = prevNameOf(ins);
  const topics = new Map(ins.topics.map((t) => [t.label, t] as const));
  const row = (kind: string, t: RankRow): ChangeRow => {
    const isNew = kind === 'new' || !t.prev;
    const delta = t.delta ?? t.count - (t.prev ?? 0);
    const said = isNew ? `none in ${prevName}` : `${delta > 0 ? 'up' : 'down'} ${fmtInt(Math.abs(delta))} on ${prevName}`;
    return {
      topic: t.label, count: t.count, text: isNew ? 'New' : signed(delta), word: isNew, tone: isNew || delta > 0 ? 'up' : 'down',
      aria: `${t.label}: ${fmtInt(t.count)} tickets, ${said}. Explore them.`,
      params: exploreParams(week, '', { topic: t.label }),
    };
  };
  return ins.findings
    .flatMap((f) => {
      const t = MOVERS.has(f.kind) && f.filter?.topic ? topics.get(f.filter.topic) : undefined;
      return t ? [row(f.kind, t)] : [];
    })
    .slice(0, LIST_ROWS);
}

export interface TopicRow {
  label: string;
  count: number;
  /** Bar length as a percentage of the top topic. */
  width: number;
  aria: string;
  params: Params;
}

/**
 * The week's biggest topics, four at most, leaving out the topics What changed already shows (`shown`), so no
 * figure appears twice on the page: the next topics take their places.
 */
export function topicRows(ins: Insight, week: DateRange, shown: readonly string[] = []): TopicRow[] {
  const skip = new Set(shown);
  const top = ins.topics.filter((t) => !skip.has(t.label)).slice(0, LIST_ROWS);
  const max = top[0]?.count || 1;
  return top.map((t) => ({
    label: t.label, count: t.count, width: Math.max(2, Math.round((t.count / max) * 1000) / 10),
    aria: `${t.label}: ${fmtInt(t.count)} tickets, ${t.share} percent of all. Explore them.`,
    params: exploreParams(week, '', { topic: t.label }),
  }));
}

export interface DayCol {
  key: string;
  dow: string;
  dnum: string;
  total: number;
  prev: number | null;
  /** Bar and comparison-marker heights as a percentage of the plot. */
  h: number;
  ph: number | null;
  partial: boolean;
  aria: string;
  params: Params;
}

export function dayCols(ins: Insight): DayCol[] {
  const prevName = prevNameOf(ins);
  const hi = Math.max(1, ...ins.series.map((p) => Math.max(p.total, p.prev ?? 0)));
  const pct = (v: number): number => Math.round((v / hi) * 1000) / 10;
  return ins.series.map((p) => {
    const [dow, dnum = ''] = p.label.split(' ');
    const before = p.prev === null ? '' : `, ${fmtInt(p.prev)} in ${prevName}`;
    return {
      key: p.key, dow, dnum, total: p.total, prev: p.prev, h: pct(p.total), ph: p.prev === null ? null : pct(p.prev),
      partial: p.partial || p.gap,
      aria: `${p.label}: ${fmtInt(p.total)} tickets${before}${p.partial || p.gap ? ', data incomplete' : ''}. Open this day in the Brief.`,
      params: briefParams(bucketRange(p.key, ins.period.granularity, ins.period), ''),
    };
  });
}

// ---- header ----

export function greeting(hour: number): string {
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** 'Week 40, 28 Sep to 4 Oct, compared with Week 39' ('21 to 27 Sep' within a month): the only place the comparison week is named. */
export function weekLine(week: DateRange, prevFrom: string | null | undefined): string {
  const sameMonth = week.from.slice(0, 7) === week.to.slice(0, 7);
  const start = sameMonth ? String(Number(week.from.slice(8, 10))) : formatDay(week.from, false);
  const base = `${weekName(week.from)}, ${start} to ${formatDay(week.to, false)}`;
  return prevFrom ? `${base}, compared with ${weekName(prevFrom)}` : base;
}
