// backend/app/routes/ticket_rules.py
import { logAction } from "../../shared/audit.ts";
import { afterwards, type Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { oneAtATime } from "../../shared/lists.ts";
import { sql } from "../../shared/sql.ts";
import type { TicketRuleIn } from "../../contract/types.ts";
import { labelWithAi } from "./ai.ts";
import { compiledRules, explain, isShipped, type Rule, stoppedRules } from "./classify.ts";
import { countCandidates, quality } from "./quality.ts";
import { hits, preview, reclassify, tooSlow } from "./runs.ts";

const MOST_RULES = 500;  // each is tried on each ticket
const TURN = "ticket rules";

type Stored = Rule & { id: number; enabled: boolean };
const out = ({ id, kind, pattern, label, priority, enabled }: Stored) => ({ id, kind, pattern, label, priority, enabled, shipped: isShipped(kind, pattern) });

const ruleOf = async (db: Db, id: number): Promise<Stored> =>
  await db.one<Stored>(sql`select * from ticket_rules where id = ${id}`) ?? refuse(404, "Rule not found");

/** Two rules with one pattern would blur which one came with Servie. */
async function refuseKnown(db: Db, { kind, pattern }: TicketRuleIn): Promise<void> {
  if (await db.value(sql`select 1 from ticket_rules where kind = ${kind} and pattern = ${pattern}`) !== undefined) refuse(409, "A rule with this pattern already exists");
}

/** Where a run that takes several calls goes on; the self-hosted server needs none. */
function afterOf(request: Request): number {
  const after = new URL(request.url).searchParams.get("after") ?? "0";
  return /^\d{1,10}$/.test(after) ? Number(after) : refuse(422, "after is the number that the last answer gave");
}

export const routes: Routes = {
  "GET /api/tickets/rules": async ({ db }) => ok((await db.all<Stored>(sql`select * from ticket_rules order by kind, priority, id`)).map(out)),

  "POST /api/tickets/rules": async ({ db, user, body }) => {
    await oneAtATime(db, TURN);
    await refuseKnown(db, body);
    if ((await db.value<number>(sql`select count(*) from ticket_rules`))! >= MOST_RULES) refuse(409, `There can be ${MOST_RULES} rules at most. Delete one first`);
    const rule = await db.insert<Stored>("ticket_rules", { ...body });
    await logAction(db, user.id, "create_ticket_rule", "ticket_rule", rule.id);
    return ok(out(rule));
  },

  "PUT /api/tickets/rules/{rule_id}": async ({ db, user, path, body }) => {
    await oneAtATime(db, TURN);
    const rule = await ruleOf(db, path.rule_id);
    if (body.kind !== rule.kind || body.pattern !== rule.pattern) {
      if (isShipped(rule.kind, rule.pattern)) refuse(409, "Shipped rules keep their pattern: disable this one and add a new rule instead");
      await refuseKnown(db, body);
    }
    const changed = (await db.update<Stored>("ticket_rules", rule.id, { ...body }))!;
    await logAction(db, user.id, "update_ticket_rule", "ticket_rule", rule.id);
    return ok(out(changed));
  },

  "DELETE /api/tickets/rules/{rule_id}": async ({ db, user, path }) => {
    await oneAtATime(db, TURN);
    const rule = await ruleOf(db, path.rule_id);
    if (isShipped(rule.kind, rule.pattern)) refuse(409, "Shipped rules can't be deleted: disable it instead");
    await logAction(db, user.id, "delete_ticket_rule", "ticket_rule", rule.id, { label: rule.label });
    await db.run(sql`delete from ticket_rules where id = ${rule.id}`);
    return ok();
  },

  "GET /api/tickets/rules/hits": async ({ db, query, request }) => {
    const { counts, next } = await hits(db, query.days, afterOf(request));
    return ok(counts, next === null ? undefined : { next });
  },

  "POST /api/tickets/rules/preview": async ({ db, query, body }) => {
    const { found, left } = await preview(db, body, query.days);
    return ok(found, left ? { left } : undefined);
  },

  "POST /api/tickets/rules/test": async ({ db, body }) => {
    const compiled = await compiledRules(db);
    const found = explain({ ...body, description: body.text }, compiled);
    const [slow] = stoppedRules(compiled);
    if (slow) tooSlow(slow.pattern);
    return ok({ kind: found.kind.value, topic: found.topic.value, application: found.application.value, trace: found });
  },

  "POST /api/tickets/reclassify": async ({ db, user }) => {
    const { left, ...done } = await reclassify(db);
    if (left) return ok(done, { left });
    await logAction(db, user.id, "reclassify_tickets", "ticket_batch", null, { rows: done.reclassified });
    return ok(done);
  },

  "GET /api/tickets/quality": async ({ db, query }) => ok(await quality(db, query)),

  "GET /api/tickets/ai-classify/candidates": async ({ db, query }) => ok({ count: await countCandidates(db, query) }),

  "POST /api/tickets/ai-classify": async ({ db, user, query, request }) => {
    const label = await labelWithAi(db, user.id, query, request);
    return afterwards(async (again) => ok(await label(again)));
  },
};
