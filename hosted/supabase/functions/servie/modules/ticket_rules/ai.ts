// Labels from the AI service for the tickets that no rule recognised (backend/app/routes/ticket_rules.py,
// _ai_classify_rows). The service takes a few tickets at a time and allows only so many calls, so one
// request labels a few of them and says how many are left.
import { LABELS_AT_ONCE, openAi, why } from "../../ai/provider.ts";
import { logAction } from "../../shared/audit.ts";
import type { Again } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { byText } from "../../shared/python.ts";
import { sql } from "../../shared/sql.ts";
import { type Period, PRESERVED } from "../tickets/store.ts";
import { applicationOf, compiledRules, CONTEXT_TOPICS, ruleText } from "./classify.ts";
import { candidates } from "./quality.ts";

const MOST_CALLS = 4;

interface Labelled {
  candidates: number;
  updated: number;
  /** Whether some of them were not asked about or not answered: another request goes on. */
  incomplete: boolean;
}

/** Reads what there is to do in the request's transaction; what it returns does it after. */
export async function labelWithAi(db: Db, userId: number, period: Period, request: Request): Promise<(again: Again) => Promise<Labelled>> {
  const ai = await openAi(db, request);
  const tickets = await db.all<{ id: number; description: string }>(sql`select r.id, r.description ${candidates(period)} order by r.id`);
  if (!ai.on) refuse(400, "The AI service is off. An administrator can turn it on");
  const topics = [...new Set(await db.values<string>(sql`select label from ticket_rules where kind = 'topic'`))].sort(byText);
  return async (again) => {
    let updated = 0, asked = 0, failed = false;
    for (let call = 0; call < MOST_CALLS && asked < tickets.length && !failed; call += 1) {
      const some = tickets.slice(asked, asked + LABELS_AT_ONCE);
      const { value, failure } = await ai.labels(again, some, topics);
      if (failure && !updated) refuse(503, `${why(failure)}. The tickets keep their labels.`);
      failed = failure !== undefined;
      asked += failed ? 0 : some.length;
      updated += await again((later) => keep(later, value, new Map(some.map(({ id, description }) => [id, description]))));
    }
    const done = { candidates: tickets.length, updated, incomplete: failed || asked < tickets.length };
    await again((later) => logAction(later, userId, "ai_classify_tickets", "ticket_batch", null, { ...done }));
    return done;
  };
}

/** The AI decides kind and topic, and the application when it names one; else the rules do for the new topic. */
async function keep(db: Db, labels: readonly { id: number; kind: string; topic: string; application: string }[], texts: ReadonlyMap<number, string>): Promise<number> {
  const rules = await compiledRules(db);
  let updated = 0;
  for (const { id, kind, topic, application } of labels) {
    const app = application && !CONTEXT_TOPICS.includes(topic) ? application : applicationOf(ruleText(texts.get(id)!), topic, rules)[0];
    // a ticket that somebody labelled in the meantime keeps that label
    updated += await db.run(sql`update ticket_rows set kind = ${kind}, topic = ${topic}, application = ${app}, label_source = 'ai'
      where id = ${id} and label_source <> all(${PRESERVED})`);
  }
  return updated;
}
