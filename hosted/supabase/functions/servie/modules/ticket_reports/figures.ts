// The counts behind a report: one line for each kind of source, topic and team of a period.
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import type { Dataset } from "../../shared/ticket_dates.ts";
import type { Span } from "../../shared/ticket_periods.ts";

export const UNASSIGNED = "Unassigned";

export interface Line { dataset: Dataset; topic: string; team: string; n: number }
export interface Figures {
  lines: Line[];
  before: Partial<Record<Dataset, number>>;
  /** The weekday with the most tickets (1 is Monday), and its tickets. */
  busiest: { weekday: number; n: number } | null;
  /** On how many days there were walk-ups. */
  walkup_days: number;
}

export async function readFigures(db: Db, span: Span, prev: Span, teams: readonly string[]): Promise<Figures> {
  const wanted = sql`(cardinality(${teams}::text[]) = 0 or coalesce(nullif(t.team, ''), ${UNASSIGNED}) = any (${teams}::text[]))`;
  const row = await db.one<Figures>(sql`
    with cur as materialized (
      select t.id, t.dataset, t.topic, t.team, (t.opened at time zone 'UTC')::date as day
      from servie.live_tickets('', ${span[0]}, ${span[1]}) t where ${wanted}
    )
    select
      (select coalesce(json_agg(x), '[]') from (
        select dataset, topic, team, count(*) as n from cur group by dataset, topic, team order by topic collate "C", team collate "C") x) as lines,
      (select coalesce(json_object_agg(dataset, n), '{}') from (
        select t.dataset, count(*) as n from servie.live_tickets('', ${prev[0]}, ${prev[1]}) t where ${wanted} group by t.dataset) x) as before,
      -- of equal ones, the one whose ticket comes first: the walk-ups before the incidents
      (select row_to_json(x) from (select extract(isodow from day)::int as weekday, count(*) as n from cur group by 1
        order by n desc, min((case dataset when 'interaction' then 0 else 1 end)::bigint * 4294967296 + id) limit 1) x) as busiest,
      (select count(distinct day) from cur where dataset = 'interaction') as walkup_days`);
  return row!;
}
