// backend/app/routes/activity.py: what the team is doing, from the history that every change writes.
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";
import { usersOut } from "../../shared/people.ts";
import { sql } from "../../shared/sql.ts";
import { utcIso } from "../../shared/time.ts";
import values from "../../contract/values.json" with { type: "json" };
import { detailOf } from "../access/history.ts";

const MOST = 100;

interface Line {
  id: number;
  actor_id: number | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  entity_label: string | null;
  detail: string;
  at: string;
}

export const routes: Routes = {
  "GET /api/activity": async ({ db, query }) => {
    const from = query.before_id === null ? sql`true` : sql`id < ${query.before_id}`;
    const lines = await db.all<Line>(sql`
      select l.id, l.actor_id, l.action, l.entity_type, l.entity_id, l.detail, l.at,
        case l.entity_type
          when 'task' then (select left(x.title, 80) from tasks x where x.id = l.entity_id)
          when 'asset' then (select x.inventory_number from assets x where x.id = l.entity_id)
          when 'loan' then (select ${values.org_defaults.storage_item}::text || ' loan #' || x.id from storage_loans x where x.id = l.entity_id)
          when 'huddle' then (select left(x.title, 80) from huddles x where x.id = l.entity_id)
          when 'leave' then (select x.leave_type || ' leave ' || x.start_date from leave_entries x where x.id = l.entity_id)
          when 'ticket_batch' then (select left(x.filename, 80) from ticket_batches x where x.id = l.entity_id)
          when 'ticket_rule' then (select left(x.label, 80) from ticket_rules x where x.id = l.entity_id)
          when 'template' then (select left(x.name, 80) from asset_templates x where x.id = l.entity_id)
          when 'warehouse' then (select left(x.name, 80) from warehouses x where x.id = l.entity_id)
          when 'key' then (select left(x.label, 80) from warehouse_keys x where x.id = l.entity_id)
          when 'user' then (select x.full_name from users x where x.id = l.entity_id)
        end as entity_label
      from (select * from audit_logs where ${from} order by id desc limit ${Math.max(1, Math.min(query.limit, MOST))}) l
      order by l.id desc`);
    const actors = await usersOut(db, lines.map((line) => line.actor_id));
    return ok(lines.map(({ actor_id, entity_label, at, ...line }) => {
      const said = detailOf(line.detail);
      const whole = said !== null && typeof said === "object" && !Array.isArray(said);
      return {
        ...line,
        actor: actors.get(actor_id ?? 0) ?? null,
        entity_label: entity_label ?? "",
        detail: whole ? said : { value: said },
        at: utcIso(at),
      };
    }));
  },
};
