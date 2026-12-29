// The period of one insight and how far its data reaches (backend/app/ticket_insights.py, Context).
import type { Clock } from "../../shared/clock.ts";
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import { accountedThrough, type Bounds, type Dataset, DATASETS, datasetBounds } from "../../shared/ticket_dates.ts";
import { type Compare, comparison, type Grain, granularity, isSingleWeek, monday, overlaps, periodLabel, type Span } from "../../shared/ticket_periods.ts";
import { addDays, daysBetween } from "../../shared/time.ts";

export const REPEAT_DAYS = 30, NORMAL_WEEKS = 26, SPARK_WEEKS = 8;

export interface Gap { dataset: Dataset; from: string; to: string; acknowledged: boolean; reason: string; ack_id: number | null }

export interface Period {
  span: Span;
  prev: Span | null;
  compare: Compare;
  grain: Grain;
  label: string;
  datasets: readonly Dataset[];
  /** Each kind's last day with a ticket. */
  through: Record<Dataset, string | null>;
  /** The last day that the uploads of each kind in scope account for; without those that have none. */
  accounted: Partial<Record<Dataset, string>>;
  /** The days that every kind in scope that has data covers. */
  covered: Span | null;
  /** The data stops inside the period: comparisons go up to here. */
  cut: string | null;
  gaps: Gap[];
  /** The comparison reaches into the data. */
  prevKnown: boolean;
  /** The kinds that comparisons may count: one that was not uploaded then would read as growth. */
  comparable: readonly Dataset[];
  /** What is read: the period, its comparison, and what the weekly lines and repeats look back on. */
  fetch: Span;
}
export interface NoPeriod { label: string; datasets: readonly Dataset[]; through: Record<Dataset, string | null> }

const least = (days: string[]) => days.reduce((a, b) => a < b ? a : b);
const most = (days: string[]) => days.reduce((a, b) => a > b ? a : b);

function resolve(from: string | null, to: string | null, first: string | null, last: string | null, today: string): Span | null {
  const lo = from ?? first ?? to;
  if (lo === null) return null;
  const hi = to ?? last ?? today;
  if (hi >= lo) return [lo, hi];
  return to === null ? [lo, lo] : [hi, hi];  // the side that the caller chose
}

function fetchSpan(span: Span, prev: Span | null): Span {
  const starts = [addDays(span[0], -REPEAT_DAYS), addDays(monday(span[1]), -7 * (SPARK_WEEKS - 1))];
  if (isSingleWeek(span)) starts.push(addDays(span[0], -7 * NORMAL_WEEKS));
  if (prev) starts.push(prev[0]);
  return [least(starts), span[1]];
}

function coveredSpan(bounds: Bounds, present: readonly Dataset[]): Span | null {
  if (!present.length) return null;
  return [most(present.map((d) => bounds[d].first!)), least(present.map((d) => accountedThrough(d, bounds[d].last)!))];
}

function comparableOf(bounds: Bounds, datasets: readonly Dataset[], present: readonly Dataset[], prev: Span | null): readonly Dataset[] {
  const whole = present.filter((d) => prev && bounds[d].first! <= prev[0]);
  return whole.length && whole.length < present.length ? whole : datasets;
}

/** The day, on the organisation's clock, that the newest upload with each kind's last tickets came. */
async function uploadDays(db: Db, present: readonly Dataset[], bounds: Bounds, zone: string): Promise<(string | null)[]> {
  const rows = await db.all<{ dataset: Dataset; day: string | null }>(sql`
    select d.dataset, (select (max(t.uploaded_at) at time zone ${zone})::date from servie.live_tickets(d.dataset, d.last, d.last) t) as day
    from unnest(${present}::text[], ${present.map((d) => bounds[d].last)}::date[]) as d (dataset, last)`);
  return present.map((dataset) => rows.find((row) => row.dataset === dataset)?.day ?? null);
}

/** An export that was made during its last day stops part of the way through it. */
const complete = (dataset: Dataset, last: string, uploaded: string | null) =>
  !uploaded || uploaded <= last ? addDays(last, -1) : accountedThrough(dataset, last)!;

/** Runs of more than a week without a ticket that touch the span, with what somebody said about them. */
async function gapsIn(db: Db, datasets: readonly Dataset[], span: Span): Promise<Gap[]> {
  const rows = await db.all<Omit<Gap, "acknowledged">>(sql`
    select d.dataset, g.gap_from as "from", g.gap_to as "to", coalesce(a.reason, '') as reason, a.id as ack_id
    from unnest(${datasets}::text[]) with ordinality as d (dataset, place)
    cross join lateral servie.ticket_gaps(d.dataset) g
    left join lateral (
      select id, reason from ticket_gap_acks k
      where k.dataset = d.dataset and k.date_from <= g.gap_from and k.date_to >= g.gap_to order by id limit 1
    ) a on true
    where g.gap_from <= ${span[1]} and g.gap_to >= ${span[0]}
    order by d.place, g.gap_from`);
  return rows.map(({ dataset, from, to, reason, ack_id }) => ({ dataset, from, to, acknowledged: ack_id !== null, reason, ack_id }));
}

export async function readPeriod(
  db: Db, clock: Clock, scope: string, from: string | null, to: string | null, compare: Compare,
): Promise<Period | NoPeriod> {
  const datasets = scope ? [scope as Dataset] : DATASETS;
  const bounds = await datasetBounds(db);
  const through = Object.fromEntries(DATASETS.map((d) => [d, bounds[d].last])) as Period["through"];
  const present = datasets.filter((d) => bounds[d].first);
  const first = present.length ? least(present.map((d) => bounds[d].first!)) : null;
  const last = present.length ? most(present.map((d) => bounds[d].last!)) : null;
  const label = periodLabel(from, to);
  const span = resolve(from, to, first, last, clock.today);
  if (!span) return { label, datasets, through };

  const prev = comparison(span, compare, clock.fyStartMonth);
  const fetch = fetchSpan(span, prev);
  const uploads = await uploadDays(db, present, bounds, clock.zone);
  const done = present.map((d, at) => complete(d, through[d]!, uploads[at]));
  const reached = done.length ? least(done) : addDays(span[0], -1);
  return {
    span, prev, compare, grain: granularity(span), label, datasets, through, fetch,
    accounted: Object.fromEntries(present.map((d) => [d, accountedThrough(d, through[d])])),
    covered: coveredSpan(bounds, present),
    cut: reached < span[1] ? reached : null,
    gaps: await gapsIn(db, datasets, fetch),
    prevKnown: prev !== null && first !== null && first <= prev[1],
    comparable: comparableOf(bounds, datasets, present, prev),
  };
}

/** The windows of the comparisons: the whole period against the whole of the one before; or, where the
 * data stops inside it, its complete days against as many from the start of the one before. Null when not
 * one day of it is complete. */
export function fairWindows(p: Period): { now: Span; before: Span | null } | null {
  if (p.cut === null) return { now: p.span, before: p.prev };
  if (p.cut < p.span[0]) return null;
  return { now: [p.span[0], p.cut], before: p.prev && [p.prev[0], addDays(p.prev[0], daysBetween(p.span[0], p.cut))] };
}

export const inGap = (p: Period, span: Span) => p.gaps.some((gap) => overlaps([gap.from, gap.to], span));
