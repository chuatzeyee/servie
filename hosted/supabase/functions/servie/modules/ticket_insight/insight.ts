// One period of tickets as the pages show it: the Insight (backend/app/ticket_insights.py, build_insight).
import { clock } from "../../shared/clock.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { round1 } from "../../shared/python.ts";
import { cached } from "../../shared/ticket_cache.ts";
import { type Bucket, buckets, type Compare, monday, overlaps, parseDay, spanDays } from "../../shared/ticket_periods.ts";
import { CONTEXT_FAMILY, hiddenTopics } from "../../shared/ticket_topics.ts";
import { addDays } from "../../shared/time.ts";
import { type Figures, type Filters, readFigures } from "./figures.ts";
import { type Finding, findingsOf, stale } from "./findings.ts";
import { inGap, type NoPeriod, type Period, readPeriod, SPARK_WEEKS } from "./period.ts";
import { serviceOf } from "./service.ts";
import { readSurveys } from "./surveys.ts";
import { insightTotals, type Labelled, labelled, rankings, share, sum, totalsOf } from "./totals.ts";

export interface InsightQuery extends Filters { scope: string; date_from: string; date_to: string; compare: string; noise: string }
interface Asked { scope: string; from: string | null; to: string | null; compare: Compare; noise: string; filters: Filters }

const HOUR_SECONDS = 3600, MICROSECONDS = 1e6;
/** As timedelta.total_seconds() / 3600: the same two divisions give the same number. */
const hours = (us: number | null): number | null => us === null ? null : round1(us / MICROSECONDS / HOUR_SECONDS);

/** What was asked for, checked in the order that the self-hosted server checks it. */
export function readQuery(q: InsightQuery): Asked {
  const from = parseDay(q.date_from, "date_from"), to = parseDay(q.date_to, "date_to");
  if (from && to && from > to) refuse(400, "date_from must not be after date_to");
  if (!["prev", "yoy", "none"].includes(q.compare)) refuse(400, "compare must be prev, yoy or none");
  if (!["hide", "show"].includes(q.noise)) refuse(400, "noise must be hide or show");
  if (!["", "interaction", "incident"].includes(q.scope)) refuse(400, "scope must be interaction or incident");
  const { topic, family, application, team, kind, department, state, priority } = q;
  return { scope: q.scope, from, to, compare: q.compare as Compare, noise: q.noise, filters: { topic, family, application, team, kind, department, state, priority } };
}

function pointsOf(p: Period, cells: readonly Bucket[], f: Figures) {
  const now = new Map(f.points.map((x) => [x.start, x])), before = new Map(f.prev_points.map((x) => [x.start, x.n]));
  const earlier = p.prev && buckets(p.prev, p.grain);
  return cells.map((cell, at) => {
    const point = now.get(cell.start);
    return {
      key: cell.key, label: cell.label, total: point?.n ?? 0, issues: point?.issues ?? 0, enquiries: point?.enquiries ?? 0,
      prev: earlier && at < earlier.length ? before.get(earlier[at].start) ?? 0 : null,  // by place in its own window
      partial: cell.start < p.span[0] || cell.end > p.span[1] || !p.covered || cell.end > p.covered[1],
      gap: inGap(p, [cell.start, cell.end]),
      median_resolution_hours: hours(point?.median ?? null),
    };
  });
}

/** The weekly totals of the eight weeks that end with the period's last. */
function sparkOf(p: Period, f: Figures) {
  const weeks = new Map(f.weeks.map((w) => [w.start, w]));
  return buckets([addDays(monday(p.span[1]), -7 * (SPARK_WEEKS - 1)), p.span[1]], "week").map(({ key }) => {
    const week = weeks.get(key);
    return { key, total: week?.n ?? 0, issues: week?.issues ?? 0, enquiries: week?.enquiries ?? 0 };
  });
}

function topicSeries(cells: readonly Bucket[], f: Figures) {
  const topics = new Map<string, Map<string, number>>();
  for (const { topic, start, n } of f.topic_points) topics.set(topic, (topics.get(topic) ?? new Map()).set(start, n));
  const total = (points: Map<string, number>) => sum([...points.values()], (n) => n);
  const place = new Map(f.topics.map((row, at) => [row.topic, at]));  // which come in the order of their names
  return [...topics].sort((a, b) => total(b[1]) - total(a[1]) || place.get(a[0])! - place.get(b[0])!)
    .map(([label, points]) => ({ label, points: cells.map(({ start }) => points.get(start) ?? 0) }));
}

function heatmap(heat: Figures["heat"]) {
  const cells = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const { day, hour, n } of heat) cells[day][hour] = n;
  return { cells, max: Math.max(...cells.flat()) };
}

function resolution({ times, by_priority, by_topic }: Figures) {
  if (!times.n) return null;
  const line = (t: { label: string; n: number; median: number }) => ({ label: t.label, count: t.n, median_hours: hours(t.median) });
  return {
    count: times.n, median_hours: hours(times.median)!, p90_hours: hours(times.p90)!,
    within: { "1d": share(times.d1, times.n), "3d": share(times.d3, times.n), "5d": share(times.d5, times.n) },
    by_priority: by_priority.map(line), by_topic: by_topic.map(line),
  };
}

function qualityOf(rows: readonly Labelled[]) {
  const shown = rows.filter((row) => row.shown);
  const fallback = sum(shown.filter((row) => row.cls === "fallback"), (row) => row.cur.n);
  return {
    fallback, fallback_pct: share(fallback, sum(shown, (row) => row.cur.n)),
    context: sum(rows.filter((row) => row.cls === "context"), (row) => row.cur.n),
    ai_labelled: sum(shown, (row) => row.ai), manual: sum(shown, (row) => row.manual),
    unclassified: sum(shown.filter((row) => row.topic.startsWith("Unclassified")), (row) => row.cur.n),
  };
}

const periodOut = (p: Period) => ({
  date_from: p.span[0], date_to: p.span[1], label: p.label, days: spanDays(p.span), granularity: p.grain as string, compare: p.compare as string,
  prev_from: p.prev?.[0] ?? null, prev_to: p.prev?.[1] ?? null, data_through: p.through,
  partial: !p.covered || p.span[1] > p.covered[1], gaps: p.gaps.filter((gap) => overlaps([gap.from, gap.to], p.span)),
});

interface Topics { hidden: readonly string[]; hideContext: boolean; hideFallback: boolean }

function assemble(p: Period, today: string, f: Figures, topics: Topics, service: ReturnType<typeof serviceOf>, cells: readonly Bucket[]) {
  const rows = labelled(f.topics, topics.hidden, topics.hideContext);
  const totals = insightTotals(p, rows, f.weeks);
  const series = pointsOf(p, cells, f);
  const quality = qualityOf(rows);
  return {
    period: periodOut(p), totals, series, spark: sparkOf(p, f),
    ...rankings(p, rows, f.ranks, totals.total, topics),
    topic_series: topicSeries(cells, f), heatmap: heatmap(f.heat), resolution: resolution(f),
    repeat: { share: share(f.repeat.tickets, totals.total), ...f.repeat },
    findings: findingsOf(p, today, rows, totals, series, quality.fallback_pct),
    quality, service,
  };
}
export type Insight = ReturnType<typeof assemble>;

/** No period at all: neither a date nor a ticket. */
function empty(p: NoPeriod, compare: Compare, topics: Topics): unknown {
  const zero = totalsOf([], "cur"), none = { total: null, issues: null, enquiries: null };
  return {
    period: { date_from: null, date_to: null, label: p.label, days: 0, granularity: "day", compare, prev_from: null, prev_to: null, data_through: p.through, partial: true, gaps: [] },
    totals: { ...zero, prev: compare === "none" ? null : zero, prev_from: null, prev_to: null, compared: null, compared_to: null, delta: none, delta_pct: none, normal: null },
    series: [], spark: [], ...rankings(null, [], [], 0, topics), topic_series: [], heatmap: heatmap([]), resolution: null,
    repeat: { share: 0, tickets: 0, callers: 0 },
    findings: stale(p.datasets, p.through, {}, null) satisfies Finding[],
    quality: qualityOf([]), service: serviceOf(null, null, false, []),
  };
}

export interface Answer { insight: Insight; /** The last day that its comparisons cover, null for the whole period. */ cut: string | null }

export async function readInsight(db: Db, asked: Asked): Promise<Answer> {
  const { scope, from, to, compare, noise, filters } = asked;
  return await cached(db, ["insight", scope, from, to, compare, noise, filters], async () => {
    const now = await clock(db);
    const hidden = await hiddenTopics(db);
    // a filter that asks for alerts by name gets them
    const hideContext = noise === "hide" && !hidden.includes(filters.topic) && filters.family !== CONTEXT_FAMILY;
    const topics = { hidden, hideContext, hideFallback: noise === "hide" };
    const p = await readPeriod(db, now, scope, from, to, compare);
    if (!("span" in p)) return { insight: empty(p, compare, topics) as Insight, cut: null };
    const figures = await readFigures(db, p, scope, filters, hidden, hideContext ? hidden : [], !topics.hideFallback);
    const cells = buckets(p.span, p.grain);
    const service = serviceOf(figures, await readSurveys(db, p), p.prev !== null, cells);
    return { insight: assemble(p, now.today, figures, topics, service, cells), cut: p.cut };
  });
}
