// Answers to satisfaction surveys on a scale of 0 to 100 (backend/app/ticket_service.py, survey_answers).
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import type { Period } from "./period.ts";

interface Scored { n: number; score: number }
export interface Surveys {
  now: Scored;
  before: Scored;
  questions: (Scored & { label: string })[];
  points: (Scored & { start: string })[];
}

const TOP_QUESTIONS = 5;

/** A question without a scale of its own gets one guessed from its answers: 0 to 1, 1 or 0 to 5, 7 or 10. */
export async function readSurveys(db: Db, p: Period): Promise<Surveys> {
  const start = p.grain === "day" ? sql`day` : p.grain === "week" ? sql`day - extract(isodow from day)::int + 1` : sql`date_trunc('month', day::timestamp)::date`;
  // rounded, or a sum of thirds would depend on the order in which they are added
  const scored = sql`count(*) as n, coalesce(round(sum(score)::numeric, 9), 0) as score`;
  const found = await db.one<Surveys>(sql`
    with given as (
      select question, value, low, high, (taken_at at time zone 'UTC')::date as day,
        max(value) over (partition by question) as top, min(value) over (partition by question) as least
      from survey_results
      where taken_at >= servie.ticket_day_start(${(p.prev ?? p.span)[0]}) and taken_at < servie.ticket_day_start(${p.span[1]}::date + 1)
    ), scaled as (
      select g.*, case when high > low then low when top <= 1 or least < 1 then 0 else 1 end as bottom,
        case when high > low then high when top <= 1 then 1 when top <= 5 then 5 when top <= 7 then 7 when top <= 10 then 10 else top end as ceiling
      from given g
    ), answers as materialized (
      select question, day, greatest(0, least(100, (value - bottom) * 100 / (ceiling - bottom))) as score,
        day between ${p.span[0]} and ${p.span[1]} as cur, day between ${p.prev?.[0] ?? null}::date and ${p.prev?.[1] ?? null}::date as prev
      from scaled
    )
    select
      (select row_to_json(x) from (select ${scored} from answers where cur) x) as now,
      (select row_to_json(x) from (select ${scored} from answers where prev) x) as before,
      (select coalesce(json_agg(x), '[]') from (select question as label, ${scored} from answers where cur group by question
        order by n desc, question collate "C" limit ${TOP_QUESTIONS}) x) as questions,
      (select coalesce(json_agg(x), '[]') from (select ${start} as start, ${scored} from answers where cur group by 1) x) as points`);
  return found!;
}
