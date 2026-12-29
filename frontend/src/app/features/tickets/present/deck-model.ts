// Pure slide-set, copy and keyboard logic for the Present deck. DOM-free and unit tested.
import { Dataset, Heatmap, Insight, Normal, Period, RankRow, Scope } from '../models';
import { fmt1, fmtInt, niceMax } from '../ui/chart-math';
import { accountedThrough } from '../state/coverage';
import { PresetKey, formatDay, parseIso, presets } from '../state/period';

export type SlideId =
  | 'title'
  | 'headline'
  | 'changes'
  | 'volume'
  | 'topics'
  | 'apps'
  | 'when'
  | 'resolution'
  | 'teams'
  | 'takeaways';

export interface SlideDef {
  id: SlideId;
  title: string; // short label for the progress segments and the slide kicker
  n: number; // 1-based position in the current set
}

/** Topics slide grouping. */
export type TopicMode = 'topics' | 'families';

/** The heatmap slide needs enough tickets for a pattern to mean anything. */
export const WHEN_MIN_TICKETS = 20;
/** The Teams slide needs teams on at least this share of tickets (walk-ups carry no assignment group). */
export const TEAM_MIN_COVERAGE = 0.05;
/** The What changed slide shows at most this many findings (the backend sends no more). */
export const FINDINGS_LIMIT = 5;

const TITLES: Record<SlideId, string> = {
  title: 'Title',
  headline: 'Headline',
  changes: 'What changed',
  volume: 'Volume',
  topics: 'Topics',
  apps: 'Applications',
  when: 'When',
  resolution: 'Resolution',
  teams: 'Teams',
  takeaways: 'Next steps',
};

const ORDER: readonly SlideId[] = Object.keys(TITLES) as SlideId[];

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const COUNT_WORDS = ['No things', 'One thing', 'Two things', 'Three things', 'Four things', 'Five things'];
const countWords = (n: number): string => COUNT_WORDS[Math.min(n, COUNT_WORDS.length - 1)];
const BUCKET_NOUN = { day: 'day', week: 'week', month: 'month' } as const;
const DATASET_NAME: Record<Dataset, string> = { interaction: 'Walk-ups', incident: 'Incidents' };

/**
 * Whether a slide has data to show. Title and headline always show; the headline explains an empty period.
 * `actions` counts the AI summary's recommended actions, which can carry the Takeaways slide on their own.
 */
function hasData(id: SlideId, i: Insight, actions: number): boolean {
  const total = i.totals.total;
  switch (id) {
    case 'title':
    case 'headline':
      return true;
    case 'changes':
      return total > 0 && i.findings.length > 0;
    case 'takeaways':
      // only the AI summary's actions are new here; findings alone would repeat What changed word for word
      return total > 0 && actions > 0;
    case 'volume':
      return total > 0 && i.series.length > 1;
    case 'topics':
      return total > 0 && i.topics.length > 0;
    case 'apps':
      return total > 0 && i.applications.length > 0;
    case 'when':
      return total >= WHEN_MIN_TICKETS;
    case 'resolution':
      return total > 0 && i.resolution !== null;
    case 'teams':
      return total > 0 && i.teams.length > 1 && teamView(i).assigned >= total * TEAM_MIN_COVERAGE;
  }
}

export interface TeamView {
  rows: RankRow[]; // shares re-based on the assigned tickets
  assigned: number; // tickets that carry an assignment group
  unassigned: number;
}

/** Teams as shares of the tickets that have a team: walk-ups carry no assignment group and would dilute every share. */
export function teamView(i: Insight): TeamView {
  const assigned = i.teams.reduce((s, r) => s + r.count, 0);
  const rows = i.teams.map((r) => ({ ...r, share: assigned > 0 ? Math.round((r.count / assigned) * 1000) / 10 : 0 }));
  return { rows, assigned, unassigned: Math.max(0, i.totals.total - assigned) };
}

/** The slides for an insight, in spec order; only the title before the data arrives. */
export function buildSlides(i: Insight | null, actions = 0): SlideDef[] {
  const ids = i ? ORDER.filter((id) => hasData(id, i, actions)) : ['title' as const];
  return ids.map((id, k) => ({ id, title: TITLES[id], n: k + 1 }));
}

/** Index of the current slide: follow it by id, else clamp the last index into the new set. */
export function resolveIndex(slides: SlideDef[], currentId: SlideId, lastIndex: number): number {
  const found = slides.findIndex((s) => s.id === currentId);
  if (found >= 0) return found;
  return Math.max(0, Math.min(lastIndex, slides.length - 1));
}

// ---- copy ----

export function scopeLabel(scope: Scope): string {
  return scope === '' ? 'Walk-ups and incidents' : DATASET_NAME[scope];
}

/** 'the previous week' | 'the previous month' | 'the same week last year' | ... */
export function comparisonPhrase(p: Period): string {
  const unit = p.days === 7 ? 'week' : /^[A-Z][a-z]{2} \d{4}$/.test(p.label) ? 'month' : 'period';
  return p.compare === 'yoy' ? `the same ${unit} last year` : `the previous ${unit}`;
}

export interface TitleLines {
  main: string; // the giant line
  sub: string; // the dates under it, '' when main says it all
  long: boolean; // set smaller so a long date range never breaks inside a date
}

/** Labels up to this length fit the giant title line. */
const SHORT_TITLE = 14;

/** Title slide lines: 'Week 28' over '6-12 Jul 2026'; a long range is named by its preset when it has one. */
export function titleLines(label: string, preset: PresetKey, fyMonth: number): TitleLines {
  const week = /^(Week \d+), (.+)$/.exec(label);
  if (week) return { main: week[1], sub: week[2], long: false };
  if (label.length <= SHORT_TITLE) return { main: label, sub: '', long: false };
  const named = preset === 'custom' ? undefined : presets(fyMonth).find((p) => p.key === preset);
  return named ? { main: named.label, sub: label, long: false } : { main: label, sub: '', long: true };
}

export interface Duration {
  value: string;
  unit: 'h' | 'days';
}

/** Hours under two days, else days. */
export function duration(hours: number): Duration {
  return hours < 48 ? { value: fmt1(hours), unit: 'h' } : { value: fmt1(hours / 24), unit: 'days' };
}

/** '16.5 h', '4 days'. */
export function durationText(hours: number): string {
  const d = duration(hours);
  return `${d.value} ${d.unit}`;
}

function datasetsIn(scope: Scope): Dataset[] {
  return scope === '' ? ['interaction', 'incident'] : [scope];
}

/** 'Walk-ups through 12 Jul 2026, Incidents through 13 Jul 2026'. */
export function dataThroughText(p: Period, scope: Scope): string {
  return datasetsIn(scope)
    .map((d) => {
      const last = p.data_through[d];
      return last ? `${DATASET_NAME[d]} through ${formatDay(last)}` : `No ${DATASET_NAME[d].toLowerCase().slice(0, -1)} data`;
    })
    .join(', ');
}

/** True when the dataset has no rows at or after the period start. */
function missingFor(p: Period, d: Dataset): boolean {
  const last = accountedThrough(d, p.data_through[d]);
  return !last || (p.date_from !== null && last < p.date_from);
}

export type DatasetSplit =
  | { kind: 'split'; walkups: number; incidents: number }
  | { kind: 'single'; note: string };

/** Walk-ups vs incidents for scope All; a dataset with no data in the period is named, never shown as 0%. */
export function datasetSplit(i: Insight, scope: Scope): DatasetSplit | null {
  if (scope !== '') return null;
  const { interaction, incident } = i.totals.by_dataset;
  if (missingFor(i.period, 'interaction')) return { kind: 'single', note: 'Incidents only: no walk-up data for this period' };
  if (missingFor(i.period, 'incident')) return { kind: 'single', note: 'Walk-ups only: no incident data for this period' };
  return { kind: 'split', walkups: interaction, incidents: incident };
}

const tickets = (n: number): string => `${fmtInt(n)} ${n === 1 ? 'ticket' : 'tickets'}`;
const pct = (n: number): string => `${fmt1(n)}%`;

function totalHeadline(i: Insight): string {
  if (i.totals.total === 0) return `No tickets between ${emptySpan(i.period)}`;
  const delta = i.totals.delta_pct.total;
  if (delta === null) return tickets(i.totals.total);
  const move = delta === 0 ? 'level with' : `${delta > 0 ? 'up' : 'down'} ${pct(Math.abs(delta))} on`;
  return `${tickets(i.totals.total)}, ${move} ${comparisonPhrase(i.period)}`;
}

/** '21 and 27 Sep 2026' (same month) or '28 Sep and 4 Oct 2026'. */
function emptySpan(p: Period): string {
  if (!p.date_from || !p.date_to) return 'the dates chosen';
  const a = parseIso(p.date_from);
  const b = parseIso(p.date_to);
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  const start = sameMonth ? String(a.getDate()) : formatDay(p.date_from, a.getFullYear() !== b.getFullYear());
  return `${start} and ${formatDay(p.date_to)}`;
}

function leaderHeadline(rows: RankRow[], verb: (r: RankRow) => string): string {
  const top = rows[0];
  return top ? verb(top) : '';
}

export interface WeekdayTotal {
  day: string; // 'Mon'
  name: string; // 'Monday'
  total: number;
  share: number; // whole % of the week's tickets
  busiest: boolean;
}

/** Tickets per weekday (Monday first) from the heatmap, with whole-number shares; no NaN when empty. */
export function weekdayTotals(h: Heatmap): WeekdayTotal[] {
  const perDay = h.cells.map((row) => row.reduce((s, v) => s + v, 0));
  const sum = perDay.reduce((s, v) => s + v, 0);
  const best = sum > 0 ? perDay.indexOf(Math.max(...perDay)) : -1;
  return perDay.map((total, i) => ({
    day: WEEKDAYS[i].slice(0, 3),
    name: WEEKDAYS[i],
    total,
    share: sum > 0 ? Math.round((total / sum) * 100) : 0,
    busiest: i === best,
  }));
}

function volumeHeadline(i: Insight): string {
  const peak = i.series.reduce((b, p) => (p.total > b.total ? p : b), i.series[0]);
  if (!peak) return '';
  return `Busiest ${BUCKET_NOUN[i.period.granularity]}: ${peak.label} with ${tickets(peak.total)}`;
}

/** Why a partly covered period's numbers are incomplete: the stale finding if there is one; null when fully covered. */
export function partialPeriodText(i: Insight): string | null {
  if (!i.period.partial) return null;
  const stale = i.findings.find((f) => f.kind === 'stale');
  return stale?.text ?? 'Part of this period is not covered by the uploaded data yet.';
}

/** Up to this many partly covered buckets are named; more are counted. */
const NAMED_PARTIAL_MAX = 3;

/**
 * 'Sat 11 and Sun 12 are incomplete days': buckets cut by the period edges or the data coverage, named because
 * an empty bucket shows no hatch; past a few they are counted and the hatch points them out.
 * Null when every bucket is complete.
 */
export function partialNote(i: Insight): string | null {
  const labels = i.series.filter((p) => p.partial || p.gap).map((p) => p.label);
  const noun = BUCKET_NOUN[i.period.granularity];
  if (labels.length === 0) return null;
  if (labels.length > NAMED_PARTIAL_MAX) return `${labels.length} ${noun}s are incomplete (hatched)`;
  if (labels.length === 1) return `${labels[0]} is an incomplete ${noun}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)} are incomplete ${noun}s`;
}

/** The statement each slide leads with: the takeaway, not a chart title. */
export function slideHeadline(id: SlideId, i: Insight, mode: TopicMode = 'topics', actions = 0): string {
  switch (id) {
    case 'title':
      return i.period.label;
    case 'headline':
      return totalHeadline(i);
    case 'changes':
      return `${countWords(Math.min(FINDINGS_LIMIT, i.findings.length))} stood out`;
    case 'volume':
      return volumeHeadline(i);
    case 'topics':
      return leaderHeadline(mode === 'topics' ? i.topics : i.families, (r) => `${r.label} led with ${tickets(r.count)} (${pct(r.share)})`);
    case 'apps':
      return leaderHeadline(i.applications, (r) => `${r.label} was named most often: ${tickets(r.count)}`);
    case 'when': {
      const b = weekdayTotals(i.heatmap).find((d) => d.busiest);
      return b ? `${b.name} carried ${b.share}% of tickets` : '';
    }
    case 'resolution':
      return i.resolution ? `Half of resolved tickets were closed within ${durationText(i.resolution.median_hours)}` : '';
    case 'teams': {
      const t = teamView(i);
      return leaderHeadline(t.rows, (r) => `${r.label} handled ${fmtInt(r.count)} of ${fmtInt(t.assigned)} assigned tickets (${Math.round(r.share)}%)`);
    }
    case 'takeaways':
      return actions > 0 ? 'What to do next' : '';
  }
}

// ---- keyboard ----

export type DeckAction =
  | { type: 'next' | 'prev' | 'first' | 'last' | 'back' | 'escape' }
  | { type: 'fullscreen' | 'blank' | 'noise' | 'theme' | 'text' | 'help' }
  | { type: 'jump'; index: number };

const KEYS: Record<string, DeckAction> = {
  ArrowRight: { type: 'next' },
  ' ': { type: 'next' },
  PageDown: { type: 'next' },
  ArrowLeft: { type: 'prev' },
  PageUp: { type: 'prev' },
  Home: { type: 'first' },
  End: { type: 'last' },
  f: { type: 'fullscreen' },
  b: { type: 'blank' },
  n: { type: 'noise' },
  t: { type: 'theme' },
  d: { type: 'text' },
  '?': { type: 'help' },
  Escape: { type: 'escape' },
};

/** In a drill these keys return to the slide rather than moving through the deck. */
const DRILL_BACK = new Set(['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Backspace']);

/** The deck action for a key, or null to let the key through. */
export function keyAction(key: string, drilled: boolean): DeckAction | null {
  if (drilled && DRILL_BACK.has(key)) return { type: 'back' };
  if (/^[1-9]$/.test(key)) return { type: 'jump', index: Number(key) - 1 };
  return KEYS[key.length === 1 ? key.toLowerCase() : key] ?? null;
}

/** The usual-range gauge, of the headline slide. */
export interface Gauge {
  bandLeft: number; // % of the track
  bandWidth: number;
  median: number;
  value: number;
  status: Normal['status'];
  text: string;
  range: string;
  basis: string;
}

const GAUGE_TEXT: Record<Normal['status'], string> = {
  below: 'Below the usual range',
  within: 'Within the usual range',
  above: 'Above the usual range',
};

/** A week's total on a track scaled to fit it and the usual range (the middle 80% of recent weeks). */
export function normalGauge(n: Normal, total: number): Gauge {
  const max = niceMax(Math.max(n.p90, total) * 1.1);
  const at = (v: number): number => Math.min(100, (v / max) * 100);
  return {
    bandLeft: at(n.p10),
    bandWidth: at(n.p90) - at(n.p10),
    median: at(n.median),
    value: at(total),
    status: n.status,
    text: GAUGE_TEXT[n.status],
    range: `${fmtInt(n.p10)}-${fmtInt(n.p90)}`,
    basis: `Middle 80% of the last ${n.weeks} complete weeks, median ${fmtInt(n.median)}`,
  };
}
