// The one query behind an insight: the tickets that count are read once, and the database counts them in
// every way that the page needs. Only counts come back, whatever the number of tickets.
//
// Times to resolve stay whole microseconds until insight.ts turns them into hours, so that the same
// division gives the same number as in Python. percentile_disc is the nearest rank.
import type { Db } from "../../shared/db.ts";
import { and, sql, type Sql } from "../../shared/sql.ts";
import { familyOf, FALLBACK_APP } from "../../shared/ticket_topics.ts";
import { fairWindows, type Period, REPEAT_DAYS } from "./period.ts";

export interface Filters {
  topic: string; family: string; application: string; team: string; kind: string; department: string; state: string; priority: string;
}
/** Tickets of one topic and kind of source in one window. */
export interface Counted { n: number; issues: number; enquiries: number; open: number }
export interface TopicRow { topic: string; dataset: string; cur: Counted; prev: Counted; now: Counted; before: Counted; ai: number; manual: number }
export interface Served { helped: number; ended: number; fast: number; timed: number }
export interface PointRow extends Served { start: string; n: number; issues: number; enquiries: number; median: number | null }
export interface RankRow { dimension: string; label: string; n: number; issues: number; enquiries: number; before: number }
export interface Timed { label: string; n: number; median: number }
export interface Figures {
  topics: TopicRow[];
  points: PointRow[];
  prev_points: { start: string; n: number }[];
  prev_served: Served;
  untimed: number;
  weeks: { start: string; n: number; issues: number; enquiries: number }[];
  topic_points: { topic: string; start: string; n: number }[];
  heat: { day: number; hour: number; n: number }[];
  ranks: RankRow[];
  times: { n: number; median: number | null; p90: number | null; d1: number; d3: number; d5: number };
  by_priority: Timed[];
  by_topic: Timed[];
  repeat: { tickets: number; callers: number };
}

const EQUAL = ["topic", "application", "team", "kind", "department", "state", "priority"] as const;
export const MAX_RANK = 50;
const TOP_TOPIC_SERIES = 8, TOP_RESOLUTION_TOPICS = 8;
const HOUR = 3_600_000_000;

async function filterSql(db: Db, f: Filters, hidden: readonly string[]): Promise<Sql> {
  const columns = { topic: sql`t.topic`, application: sql`t.application`, team: sql`t.team`, kind: sql`t.kind`, department: sql`t.department`, state: sql`t.state`, priority: sql`t.priority` };
  const parts = EQUAL.filter((name) => f[name]).map((name) => sql`${columns[name]} = ${f[name]}`);
  if (f.family) {
    const topics = await db.values<string>(sql`select distinct topic from ticket_rows`);
    parts.push(sql`t.topic = any(${topics.filter((topic) => familyOf(topic, hidden) === f.family)}::text[])`);
  }
  return and(parts);
}

const NO_DAY = "infinity";  // no ticket is inside [infinity, infinity]
const window = (span: readonly [string, string] | null | undefined) => {
  const [from, to] = span ?? [NO_DAY, NO_DAY];
  return sql`(t.day between ${from}::date and ${to}::date)`;
};
const counted = (flag: Sql) => sql`json_build_object(
  'n', count(*) filter (where ${flag}), 'issues', count(*) filter (where ${flag} and kind = 'Issue'),
  'enquiries', count(*) filter (where ${flag} and kind = 'Enquiry'), 'open', count(*) filter (where ${flag} and open))`;
const list = (query: Sql) => sql`(select coalesce(json_agg(x), '[]') from (${query}) x)`;

/** `leaveOut`: the topics that "Hide alerts" takes out of every figure, or none; `hidden`: all that are
 * not IT demand; `rankFallback`: whether what no rule matched may be in a ranking. */
export async function readFigures(
  db: Db, p: Period, scope: string, filters: Filters, hidden: readonly string[], leaveOut: readonly string[], rankFallback: boolean,
): Promise<Figures> {
  const fair = fairWindows(p);
  const start = p.grain === "day" ? sql`t.day` : p.grain === "week" ? sql`t.week` : sql`date_trunc('month', t.day::timestamp)::date`;
  const served = sql`count(*) filter (where helped) as helped, count(*) filter (where ended) as ended,
    count(*) filter (where us <= ${72 * HOUR}) as fast, count(us) as timed`;
  const mix = sql`count(*) as n, count(*) filter (where kind = 'Issue') as issues, count(*) filter (where kind = 'Enquiry') as enquiries`;
  const row = await db.one<Figures>(sql`
    with live as (
      select t.dataset, t.opened, (t.opened at time zone 'UTC')::date as day, t.kind, t.topic, t.application, t.team, t.department,
        t.priority, t.caller, t.label_source, lower(t.state collate "C") as state,
        -- incidents only: the time that a walk-up was closed is minutes at the counter
        case when t.dataset = 'incident' then round(date_part('epoch', coalesce(t.resolved_at, t.closed_at) - t.opened) * 1000000)::bigint end as us
      from servie.live_tickets(${scope}, ${p.fetch[0]}, ${p.fetch[1]}) t
      where ${await filterSql(db, filters, hidden)}
    ), every as materialized (
      select t.dataset, t.opened, t.day, t.kind, t.topic, t.application, t.team, t.department, t.priority, t.caller, t.label_source,
        t.day - extract(isodow from t.day)::int + 1 as week,
        case when t.us >= 0 then t.us end as us,
        t.topic <> all (${leaveOut}::text[]) as shown,
        t.state <> '' and t.state not like 'closed%' and t.state not like 'resolved%' and t.state not like 'cancel%' as open,
        t.dataset = 'interaction' and t.state like 'closed%' as ended,
        t.dataset = 'interaction' and t.state = 'closed complete' as helped,
        t.dataset = 'incident' and (t.us is null or t.us < 0) and (t.state like 'closed%' or t.state like 'resolved%') as untimed,
        ${window(p.span)} as cur, ${window(p.prev)} as prev, ${window(fair?.now)} as now, ${window(fair?.before)} as before
      from live t
    ), cur as materialized (
      select t.*, ${start} as start from every t where t.cur and t.shown
    )
    select
      ${list(sql`select topic, dataset, ${counted(sql`cur`)} as cur, ${counted(sql`prev`)} as prev, ${counted(sql`now`)} as now,
          ${counted(sql`before`)} as before, count(*) filter (where cur and label_source = 'ai') as ai,
          count(*) filter (where cur and label_source = 'manual') as manual
        from every where cur or prev group by topic, dataset order by topic collate "C", dataset`)} as topics,
      ${list(sql`select start, ${mix}, percentile_disc(0.5) within group (order by us) as median, ${served} from cur group by start`)} as points,
      ${list(sql`select ${start} as start, count(*) as n from every t where prev and shown group by 1`)} as prev_points,
      (select row_to_json(x) from (select ${served} from every where prev and shown) x) as prev_served,
      (select count(*) from cur where untimed) as untimed,
      ${list(sql`select week as start, ${mix} from every where shown group by week`)} as weeks,
      ${list(sql`select topic, start, count(*) as n from cur join (
          select topic from cur where servie.ticket_topic_class(topic, ${hidden}::text[]) = 'demand'
          group by topic order by count(*) desc, topic collate "C" limit ${TOP_TOPIC_SERIES}
        ) top using (topic) group by topic, start`)} as topic_points,
      ${list(sql`select extract(isodow from day)::int - 1 as day, extract(hour from opened at time zone 'UTC')::int as hour, count(*) as n
        from cur group by 1, 2`)} as heat,
      ${list(ranks(rankFallback))} as ranks,
      (select row_to_json(x) from (
        select count(us) as n, percentile_disc(0.5) within group (order by us) as median, percentile_disc(0.9) within group (order by us) as p90,
          count(*) filter (where us <= ${24 * HOUR}) as d1, count(*) filter (where us <= ${72 * HOUR}) as d3,
          count(*) filter (where us <= ${120 * HOUR}) as d5
        from cur) x) as times,
      ${list(sql`select priority as label, count(*) as n, percentile_disc(0.5) within group (order by us) as median
        from cur where us is not null and priority <> '' group by priority order by priority collate "C"`)} as by_priority,
      ${list(sql`select topic as label, count(*) as n, percentile_disc(0.5) within group (order by us) as median
        from cur where us is not null and topic <> '' group by topic order by n desc, topic collate "C" limit ${TOP_RESOLUTION_TOPICS}`)} as by_topic,
      -- a ticket repeats when its caller's last but one before it was at most 30 days earlier
      (select row_to_json(x) from (
        select count(*) as tickets, count(distinct caller) as callers from (
          select caller, cur, opened, lag(opened, 2) over (partition by caller order by opened) as second from every where shown and caller <> ''
        ) c where cur and second >= opened - make_interval(days => ${REPEAT_DAYS})
      ) x) as repeat`);
  return row!;
}

/** The first of each ranking but those by topic and family, which topics.ts makes from the topics. */
const ranks = (fallback: boolean) => sql`
  select dimension, label, n, issues, enquiries, before from (
    select r.*, row_number() over (partition by dimension order by n desc, label collate "C") as place from (
      select case grouping(application, team, department, priority) when 7 then 'applications' when 11 then 'teams' when 13 then 'departments' else 'priorities' end as dimension,
        coalesce(application, team, department, priority) as label, count(*) filter (where cur) as n,
        count(*) filter (where cur and kind = 'Issue') as issues, count(*) filter (where cur and kind = 'Enquiry') as enquiries,
        count(*) filter (where prev) as before
      from every where shown and (cur or prev) group by grouping sets (application, team, department, priority)
    ) r where n > 0 and label <> '' and (${fallback} or dimension <> 'applications' or label <> ${FALLBACK_APP})
  ) placed where place <= ${MAX_RANK} order by dimension, place`;
