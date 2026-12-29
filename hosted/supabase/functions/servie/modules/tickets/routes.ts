// backend/app/routes/tickets.py. How a file arrives is in modules/ticket_import.
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { familyOf, hiddenTopics } from "../../shared/ticket_topics.ts";
import { localIso } from "../../shared/time.ts";
import { ONLY_ROWS } from "../ticket_import/routes.ts";
import { compiledRules, explain } from "../ticket_rules/classify.ts";
import { download } from "./download.ts";
import { ranked } from "./order.ts";
import { backfill, sources } from "./sources.ts";
import { explore, live, orderBy, parseNoise, PRESERVED } from "./store.ts";

const MOST_ROWS = 200, DELETED_AT_ONCE = 4_000;

interface Ticket {
  id: number;
  dataset: string;
  opened: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  description: string;
  incident_type: string;
  category: string;
  subcategory: string;
  kind: string;
  topic: string;
  application: string;
  label_source: string;
}
const SHOWN = sql`r.id, r.number, b.dataset, r.opened, r.resolved_at, r.closed_at, r.caller, r.department, r.incident_type, r.category, r.subcategory,
  r.description, r.state, r.priority, r.assignment_group, r.team, r.assigned_to, r.location, r.kind, r.topic, r.application, r.label_source,
  servie.resolution_hours(r.opened, coalesce(r.resolved_at, r.closed_at)) as resolution_hours`;

const FACETS = { topics: "topic", applications: "application", teams: "team", departments: "department", states: "state", priorities: "priority", kinds: "kind" };
const FACET_ORDER = ["topics", "families", "applications", "teams", "departments", "states", "priorities", "kinds"];
type Counts = Map<string, number>;

export const routes: Routes = {
  "POST /api/tickets/upload": () => refuse(415, ONLY_ROWS),

  "GET /api/tickets/backfill": async ({ db }) => ok(await backfill(db)),

  "DELETE /api/tickets/batches/{batch_id}": async ({ db, user, path }) => {
    const id = path.batch_id;
    if (await db.value(sql`select 1 from ticket_batches where id = ${id} for update`) === undefined) refuse(404, "Batch not found");
    // some at a time: for each the search looks for an earlier upload of the ticket, and no statement may take long
    while (await db.run(sql`delete from ticket_rows where id in (select id from ticket_rows where batch_id = ${id} order by id limit ${DELETED_AT_ONCE})`));
    await logAction(db, user.id, "delete_ticket_batch", "ticket_batch", id);
    await db.run(sql`delete from ticket_batches where id = ${id}`);
    return ok();
  },

  "GET /api/tickets/sources": async ({ db }) => ok(await sources(db)),

  "POST /api/tickets/coverage/acks": async ({ db, user, body }) => {
    const { id } = await db.insert<{ id: number }>("ticket_gap_acks", { ...body, created_by_id: user.id });
    await logAction(db, user.id, "ack_ticket_gap", "ticket_gap_ack", id, { ...body });
    return ok({ id, ...body });
  },

  "DELETE /api/tickets/coverage/acks/{ack_id}": async ({ db, user, path }) => {
    if (!await db.run(sql`delete from ticket_gap_acks where id = ${path.ack_id}`)) refuse(404, "Acknowledgement not found");
    await logAction(db, user.id, "unack_ticket_gap", "ticket_gap_ack", path.ack_id);
    return ok();
  },

  "GET /api/tickets/rows": async ({ db, query }) => {
    const order = orderBy(query.sort);
    const limit = Math.max(1, Math.min(query.limit, MOST_ROWS)), page = Math.max(1, query.page);
    const rows = await explore(db, query), hidden = await hiddenTopics(db);
    const total = (await db.value<number>(sql`select count(*) ${rows}`))!;
    const offset = (page - 1) * limit;
    // the numbers first: sorting whole tickets would take the disk
    const ids = offset >= total ? [] : await db.values<number>(sql`select r.id ${rows} order by ${order} limit ${limit} offset ${offset}`);
    const found = await db.all<Ticket>(sql`select ${SHOWN} from unnest(${ids}::int[]) with ordinality o(id, place)
      join ticket_rows r on r.id = o.id join ticket_batches b on b.id = r.batch_id order by o.place`);
    return ok(found.map((row) => ({
      ...row, opened: localIso(row.opened), resolved_at: localIso(row.resolved_at), closed_at: localIso(row.closed_at), family: familyOf(row.topic, hidden),
    })), { total, page, limit });
  },

  "GET /api/tickets/rows/{row_id}/explain": async ({ db, path }) => {
    const row = await db.one<Ticket>(sql`select * from ticket_rows where id = ${path.row_id}`) ?? refuse(404, "Ticket not found");
    const found = explain(row, await compiledRules(db));
    if (!PRESERVED.includes(row.label_source)) return ok(found);
    // the labels that the AI or a person gave are their own reason; the kind keeps the reason a rule would have
    const own = (value: string) => ({ value, source: row.label_source, rule: null });
    return ok({ kind: { ...found.kind, value: row.kind }, topic: own(row.topic), application: own(row.application) });
  },

  "GET /api/tickets/facets": async ({ db, query }) => {
    const hide = parseNoise(query.noise), hidden = await hiddenTopics(db);
    const rows = live(query, hide ? [sql`r.topic <> all(${hidden})`] : []);
    const columns = Object.values(FACETS);
    const counted = await db.all<Record<string, string> & { place: number; n: number }>(sql`
      select r.topic, r.application, r.team, r.department, r.state, r.priority, r.kind, count(*) as n,
        grouping(r.topic, r.application, r.team, r.department, r.state, r.priority, r.kind) as place ${rows}
      group by grouping sets ((r.topic), (r.application), (r.team), (r.department), (r.state), (r.priority), (r.kind))`);
    const counts: Record<string, Counts> = Object.fromEntries(FACET_ORDER.map((key) => [key, new Map()]));
    for (const row of counted) {
      const at = columns.findIndex((_, i) => !(row.place & (1 << (columns.length - 1 - i))));
      const label = row[columns[at]];
      if (label) counts[Object.keys(FACETS)[at]].set(label, row.n);
    }
    for (const [topic, n] of counts.topics) counts.families.set(familyOf(topic, hidden), (counts.families.get(familyOf(topic, hidden)) ?? 0) + n);
    return ok(Object.fromEntries(FACET_ORDER.map((key) => [key, ranked(counts[key])])));
  },

  "GET /api/tickets/download": async ({ db, query }) => await download(db, query),
};
