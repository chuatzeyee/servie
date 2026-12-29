// backend/app/routes/ticket_exclusions.py
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";
import { oneAtATime } from "../../shared/lists.ts";
import { byText } from "../../shared/python.ts";
import { sql } from "../../shared/sql.ts";
import { ranked } from "../tickets/order.ts";
import { live } from "../tickets/store.ts";
import { CONTEXT_TOPICS } from "../ticket_rules/classify.ts";

export const routes: Routes = {
  "GET /api/tickets/exclusions": async ({ db }) => ok((await db.values<string>(sql`select topic from ticket_exclusions`)).sort(byText)),

  "GET /api/tickets/exclusions/topics": async ({ db, query }) => {
    const excluded = new Set(await db.values<string>(sql`select topic from ticket_exclusions`));
    const counts = await db.all<{ topic: string; n: number }>(sql`select r.topic, count(*) as n ${
      live(query, [sql`r.topic <> ''`, sql`r.topic <> all(${CONTEXT_TOPICS})`])} group by r.topic`);
    const rows = ranked(new Map(counts.map(({ topic, n }) => [topic, n]))).map((row) => ({ ...row, excluded: excluded.has(row.label) }));
    const seen = new Set(counts.map(({ topic }) => topic));
    const others = [...excluded].filter((topic) => !seen.has(topic)).sort(byText);
    return ok([...rows, ...others.map((label) => ({ label, count: 0, excluded: true }))]);
  },

  "PUT /api/tickets/exclusions": async ({ db, user, body }) => {
    const topics = [...new Set(body.topics)].sort(byText);
    await oneAtATime(db, "ticket exclusions");  // two at once would leave a mixture, or fail
    await db.run(sql`delete from ticket_exclusions`);
    await db.run(sql`insert into ticket_exclusions (topic, created_by_id) select topic, ${user.id} from unnest(${topics}::text[]) topic`);
    await logAction(db, user.id, "set_ticket_exclusions", "ticket_exclusions", null, { topics });
    return ok(topics);
  },
};
