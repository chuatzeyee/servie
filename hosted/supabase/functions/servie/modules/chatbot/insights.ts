// For managers: how IT help is doing, which questions it could not answer or answered badly, and the
// articles that it leans on. No names (insights() of backend/app/routes/chatbot.py, counted in SQL).
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import { utcIso } from "../../shared/time.ts";

/** Questions are deleted after this. */
export const KEEP_DAYS = 90;
const MOST_GAPS = 50;
const TOP_CITED = 8;

export async function insights(db: Db, asked: number, tickets: boolean) {
  const days = Math.max(1, Math.min(asked, KEEP_DAYS));
  const since = new Date(db.now.getTime() - days * 86_400_000).toISOString();
  const counts = await db.one(sql`
    select count(*) as questions, count(*) filter (where matched) as matched, count(*) filter (where rating > 0) as helpful,
           count(*) filter (where rating < 0) as not_helpful
    from chat_questions where created_at >= ${since}`);
  const gaps = await db.all<{ question: string; created_at: string; matched: boolean }>(sql`
    select question, created_at, matched from chat_questions
    where created_at >= ${since} and (not matched or rating < 0) order by id desc limit ${MOST_GAPS}`);
  // without access to tickets: articles only, and none that is for support staff
  const sources = await db.all(sql`
    select c.ref, coalesce(a.title, '') as title, count(*) as count
    from chat_questions q cross join lateral string_to_table(q.cited, ',') with ordinality c(ref, place)
    left join kb_articles a on a.number = c.ref
    where q.created_at >= ${since} and c.ref <> '' and (${tickets} or not a.staff_only)
    group by c.ref, a.title order by count(*) desc, max(q.id) desc, (array_agg(c.place order by q.id desc, c.place))[1] limit ${TOP_CITED}`);
  return {
    // asked_at says no zone, as on the self-hosted server: it is UTC
    days, ...counts,
    gaps: gaps.map(({ question, created_at, matched }) => ({ question, asked_at: utcIso(created_at).slice(0, -"+00:00".length), reason: matched ? "not helpful" : "no article" })),
    top_sources: sources,
  };
}
