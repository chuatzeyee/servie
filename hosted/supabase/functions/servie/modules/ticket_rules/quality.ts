// What the rules did not recognise (backend/app/routes/ticket_rules.py, quality).
import type { Db } from "../../shared/db.ts";
import { sql, type Sql } from "../../shared/sql.ts";
import { byText } from "../../shared/python.ts";
import { hiddenTopics } from "../../shared/ticket_topics.ts";
import { cut, words } from "../ticket_import/cells.ts";
import { ranked } from "../tickets/order.ts";
import { live, parseScope, type Period, PRESERVED } from "../tickets/store.ts";
import { FALLBACK_APP, SOFTWARE_TOPIC } from "./classify.ts";

const MOST_REPEATED = 20, SHOWN_TEXT = 200;

/** Tickets without a rule that fits, which neither the AI nor a person has labelled yet. */
const CANDIDATES: Sql[] = [
  sql`r.description <> ''`, sql`r.label_source <> all(${PRESERVED})`,
  sql`r.topic = 'Other' or r.topic like 'General %' or r.topic like '% (from category)' or (r.topic = ${SOFTWARE_TOPIC} and r.application = ${FALLBACK_APP})`,
];
export function candidates(period: Period): Sql {
  parseScope(period.scope);  // named before a wrong day here
  return live(period, CANDIDATES);
}
export const countCandidates = async (db: Db, period: Period): Promise<number> => (await db.value<number>(sql`select count(*) ${candidates(period)}`))!;

export async function quality(db: Db, period: Period) {
  parseScope(period.scope);
  const fallback = [sql`servie.ticket_topic_class(r.topic, ${await hiddenTopics(db)}) = 'fallback'`];
  const labels = await db.all<{ topic: string; n: number }>(sql`select r.topic, count(*) as n ${live(period, fallback)} group by r.topic`);
  // the same text once with its count, in the order of the first ticket that has it
  const texts = await db.all<{ description: string; n: number }>(sql`
    select r.description, count(*) as n ${live(period, [...fallback, sql`r.description <> ''`])} group by r.description order by min(r.id)`);
  const groups = new Map<string, Map<string, number>>();
  for (const { description, n } of texts) {
    const text = words(description).join(" ");
    if (!text) continue;
    const forms = groups.get(text.toLowerCase()) ?? new Map<string, number>();
    groups.set(text.toLowerCase(), forms.set(text, (forms.get(text) ?? 0) + n));
  }
  const repeated = [...groups.values()].flatMap((forms) => {
    const count = [...forms.values()].reduce((a, b) => a + b, 0);
    // the form that most tickets have, and of two alike the first
    return count < 2 ? [] : [{ text: [...forms].reduce((best, form) => form[1] > best[1] ? form : best)[0], count }];
  });
  repeated.sort((a, b) => b.count - a.count || byText(a.text, b.text));
  return {
    fallback_by_label: ranked(new Map(labels.map(({ topic, n }) => [topic, n]))),
    repeated: repeated.slice(0, MOST_REPEATED).map(({ text, count }) => ({ text: cut(text, SHOWN_TEXT), count })),
    ai_candidates: await countCandidates(db, period),
  };
}
