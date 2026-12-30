// The agenda of a huddle: what is on it, and in which order.
import { requireModuleOn } from "../../shared/access.ts";
import { clock } from "../../shared/clock.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { addDays } from "../../shared/time.ts";
import { huddleOut, huddleToChange, tasksHidden } from "./out.ts";

/** An approval that is due within this many days comes up. */
const APPROVAL_DAYS = 14;

export const agenda: Routes = {
  "POST /api/huddles/{huddle_id}/items": async ({ db, user, path, body }) => {
    const huddle = await huddleToChange(db, path.huddle_id);
    let title = body.title;
    if (body.task_id !== null) {
      await requireModuleOn(db, "tasks");
      const task = await db.one<{ title: string }>(sql`select title from tasks where id = ${body.task_id}`);
      if (!task || await tasksHidden(db, user)) refuse(404, "Task not found");
      title ||= task.title;
    }
    if (!title) refuse(400, "Enter a title or choose a task");
    await db.run(sql`insert into huddle_items (huddle_id, position, source, task_id, title, notes)
      select ${huddle.id}, count(*), ${body.source}, ${body.task_id}, ${title}, ${body.notes} from huddle_items where huddle_id = ${huddle.id}`);
    return ok(await huddleOut(db, huddle.id, user));
  },

  // flagged, blocked, overdue, or with an approval that comes near; each with the reasons why
  "POST /api/huddles/{huddle_id}/agenda/auto": async ({ db, user, path }) => {
    await requireModuleOn(db, "tasks");
    const huddle = await huddleToChange(db, path.huddle_id);
    const { today } = await clock(db);
    await db.run(sql`insert into huddle_items (huddle_id, position, source, task_id, title, notes)
      select ${huddle.id}, (select count(*) from huddle_items where huddle_id = ${huddle.id})
          + row_number() over (order by t.approval_due nulls last, t.end_date nulls last, t.id) - 1 as place,
        'auto', t.id, t.title, concat_ws('; ',
          case when t.raise_at_huddle then 'flagged for huddle' end,
          case when t.status = 'blocked' then 'blocked' end,
          case when t.end_date < ${today}::date then 'overdue since ' || t.end_date end,
          'approval due ' || t.approval_due)
      from tasks t
      where t.status <> 'done'
        and (t.raise_at_huddle or t.status = 'blocked' or t.end_date < ${today}::date or t.approval_due <= ${addDays(today, APPROVAL_DAYS)}::date)
        and not exists (select 1 from huddle_items i where i.huddle_id = ${huddle.id} and i.task_id = t.id)
      order by place`);
    return ok(await huddleOut(db, huddle.id, user));
  },

  "POST /api/huddles/{huddle_id}/items/reorder": async ({ db, user, path, body }) => {
    const huddle = await huddleToChange(db, path.huddle_id);
    const held = new Set(await db.values<number>(sql`select id from huddle_items where huddle_id = ${huddle.id}`));
    const sent = new Set(body.item_ids);
    if (sent.size !== held.size || ![...sent].every((id) => held.has(id))) refuse(400, "item_ids must match huddle items");
    // of an item that is named twice, the last place counts
    await db.run(sql`update huddle_items i set position = sent.place
      from (select id, max(at) - 1 as place from unnest(${body.item_ids}::int[]) with ordinality as x (id, at) group by id) sent
      where i.id = sent.id`);
    return ok(await huddleOut(db, huddle.id, user));
  },

  "DELETE /api/huddles/{huddle_id}/items/{item_id}": async ({ db, user, path }) => {
    const huddle = await huddleToChange(db, path.huddle_id);
    if (!await db.run(sql`delete from huddle_items where id = ${path.item_id} and huddle_id = ${huddle.id}`)) refuse(404, "Item not found");
    return ok(await huddleOut(db, huddle.id, user));
  },
};
