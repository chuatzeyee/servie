// The totals of a period and of what it is compared with, and the rankings (backend/app/ticket_insights.py).
import { round1 } from "../../shared/python.ts";
import { type Dataset, DATASETS } from "../../shared/ticket_dates.ts";
import { deltaPct, isSingleWeek } from "../../shared/ticket_periods.ts";
import { FALLBACK_APP, familyClass, familyOf, type TopicClass, topicClass } from "../../shared/ticket_topics.ts";
import { addDays } from "../../shared/time.ts";
import { type Counted, type Figures, MAX_RANK, type RankRow, type TopicRow } from "./figures.ts";
import { fairWindows, inGap, NORMAL_WEEKS, type Period } from "./period.ts";

const NORMAL_MIN_WEEKS = 8;
const DELTA_MIN_BASE = 20;  // a percentage of fewer tickets than this says nothing
const NEW_MIN = 3;
const CLASSES = ["demand", "fallback", "context"] as const;
const CHANGES = ["total", "issues", "enquiries"] as const;

/** A topic's tickets of one kind of source, with what the label means. */
export type Labelled = TopicRow & { cls: TopicClass; shown: boolean };

export const labelled = (rows: readonly TopicRow[], hidden: readonly string[], hideContext: boolean): Labelled[] =>
  rows.map((row) => {
    const cls = topicClass(row.topic, hidden);
    return { ...row, cls, shown: !hideContext || cls !== "context" };
  });

export const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((total, row) => total + of(row), 0);
export const share = (n: number, total: number) => total ? round1(n * 100 / total) : 0;

/** `by_class` counts every ticket, those that are left out too; `hidden` is how many those are. */
export function totalsOf(rows: readonly Labelled[], window: "cur" | "prev" | "now" | "before") {
  const shown = rows.filter((row) => row.shown);
  const of = (name: keyof Counted) => sum(shown, (row) => row[window][name]);
  return {
    total: of("n"), issues: of("issues"), enquiries: of("enquiries"),
    by_dataset: Object.fromEntries(DATASETS.map((d) => [d, sum(shown.filter((row) => row.dataset === d), (row) => row[window].n)])) as Record<Dataset, number>,
    by_class: Object.fromEntries(CLASSES.map((cls) => [cls, sum(rows.filter((row) => row.cls === cls), (row) => row[window].n)])) as Record<TopicClass, number>,
    hidden: sum(rows.filter((row) => !row.shown), (row) => row[window].n),
    open: of("open"),
  };
}

export interface Normal { p10: number; median: number; p90: number; status: "below" | "within" | "above"; weeks: number }

/** The nearest rank. */
const rank = (ordered: number[], percent: number) => ordered[Math.max(0, Math.ceil(percent / 100 * ordered.length) - 1)];

/** The usual size of a week, from the covered weeks before it; null for any other period. */
function normalOf(p: Period, weeks: Figures["weeks"], total: number): Normal | null {
  if (!isSingleWeek(p.span) || p.cut !== null) return null;  // a week cut short is never "below normal"
  const counts = new Map(weeks.map((week) => [week.start, week.n]));
  const history: number[] = [];
  for (let back = 1; back <= NORMAL_WEEKS; back += 1) {
    const start = addDays(p.span[0], -7 * back), end = addDays(start, 6);
    if (p.covered && start >= p.covered[0] && end <= p.covered[1] && !inGap(p, [start, end])) history.push(counts.get(start) ?? 0);
  }
  if (history.length < NORMAL_MIN_WEEKS) return null;
  history.sort((a, b) => a - b);
  const [p10, median, p90] = [10, 50, 90].map((percent) => rank(history, percent));
  return { p10, median, p90, status: total < p10 ? "below" : total > p90 ? "above" : "within", weeks: history.length };
}

export function insightTotals(p: Period, rows: readonly Labelled[], weeks: Figures["weeks"]) {
  const totals = totalsOf(rows, "cur");
  const fair = p.prev && fairWindows(p);
  const [now, before] = fair ? [totalsOf(rows, "now"), totalsOf(rows, "before")] : [null, null];
  const change = <T>(of: (now: number, before: number) => T) =>
    Object.fromEntries(CHANGES.map((name) => [name, now && before ? of(now[name], before[name]) : null])) as Record<typeof CHANGES[number], T | null>;
  return {
    ...totals,
    prev: before,
    prev_from: fair?.before?.[0] ?? null,
    prev_to: fair?.before?.[1] ?? null,
    compared: now?.total ?? null,
    compared_to: fair ? p.cut : null,
    delta: change((a, b) => a - b),
    delta_pct: change((a, b) => b >= DELTA_MIN_BASE ? deltaPct(a, b) : null),
    normal: normalOf(p, weeks, totals.total),
  };
}
export type Totals = ReturnType<typeof insightTotals>;

type Ranked = Omit<RankRow, "dimension">;

/** Adds up rows that have a label in common, the most first; equal ones stay in the order they came. */
function ranking(rows: readonly Labelled[], labelOf: (row: Labelled) => string): Ranked[] {
  const found = new Map<string, Ranked>();
  for (const row of rows.filter((r) => r.shown)) {
    const label = labelOf(row);
    const so = found.get(label) ?? { label, n: 0, issues: 0, enquiries: 0, before: 0 };
    found.set(label, {
      label, n: so.n + row.cur.n, issues: so.issues + row.cur.issues, enquiries: so.enquiries + row.cur.enquiries, before: so.before + row.prev.n,
    });
  }
  return [...found.values()].filter((r) => r.n && r.label).sort((a, b) => b.n - a.n);
}

export function rankings(p: Period | null, rows: readonly Labelled[], ranks: readonly RankRow[], total: number, topics: { hidden: readonly string[]; hideContext: boolean; hideFallback: boolean }) {
  const unseen = (cls: TopicClass) => (topics.hideFallback && cls === "fallback") || (topics.hideContext && cls === "context");
  const lines = (found: readonly Ranked[], classOf: (label: string) => TopicClass, more: (label: string) => object = () => ({})) =>
    found.filter((r) => !unseen(classOf(r.label))).slice(0, MAX_RANK).map(({ label, n, issues, enquiries, before }) => {
      const prev = p?.prevKnown ? before : null;
      return {
        label, count: n, prev, delta: prev === null ? null : n - prev, delta_pct: deltaPct(n, prev), issues, enquiries,
        share: share(n, total), cls: classOf(label), new: prev === 0 && n >= NEW_MIN, ...more(label),
      };
    });
  const family = (topic: string) => familyOf(topic, topics.hidden);
  const demand = (): TopicClass => "demand";
  const of = (dimension: string) => ranks.filter((r) => r.dimension === dimension);
  return {
    topics: lines(ranking(rows, (row) => row.topic), (topic) => topicClass(topic, topics.hidden), (topic) => ({ family: family(topic) })),
    families: lines(ranking(rows, (row) => family(row.topic)).sort((a, b) => b.n - a.n || (a.label < b.label ? -1 : 1)), familyClass),
    applications: lines(of("applications"), (label) => label === FALLBACK_APP ? "fallback" : "demand"),
    teams: lines(of("teams"), demand),
    departments: lines(of("departments"), demand),
    priorities: lines(of("priorities"), demand),
  };
}
