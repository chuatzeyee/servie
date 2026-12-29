// backend/app/routes/workload.py: who has too much open work. A task counts for its owner and for
// everybody it is shared with.
import { visibleUserIds } from "../../shared/access.ts";
import { clock } from "../../shared/clock.ts";
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";
import { usersOut } from "../../shared/people.ts";
import { sql } from "../../shared/sql.ts";
import { addDays } from "../../shared/time.ts";
import { briefsOut } from "../tasks/out.ts";

const SHOWN = 20;
const NOTHING = { open_count: 0, due_week: 0, overdue: 0, blocked: 0, urgent: 0 };

type Work = typeof NOTHING & { user_id: number; first: number[] };

export const routes: Routes = {
  "GET /api/workload": async ({ db, user, access }) => {
    const { today } = await clock(db);
    const visible = await visibleUserIds(db, user, "workload", access);
    const people = await db.values<number>(sql`select id from users
      where status = 'active' and ${visible ? sql`id = any(${visible}::int[])` : sql`true`} order by full_name, id`);
    // each person's tasks once, the one that is due first at the top
    const work = await db.all<Work>(sql`
      with involved as (
        select t.owner_id as user_id, t.id, t.end_date, t.status, t.priority from tasks t where t.status <> 'done'
        union
        select c.user_id, t.id, t.end_date, t.status, t.priority from tasks t join task_collaborators c on c.task_id = t.id where t.status <> 'done'),
      placed as (select *, row_number() over (partition by user_id order by end_date nulls last, id) as place from involved where user_id = any(${people}::int[]))
      select user_id, count(*) as open_count,
        count(*) filter (where end_date between ${today}::date and ${addDays(today, 7)}::date) as due_week,
        count(*) filter (where end_date < ${today}::date) as overdue,
        count(*) filter (where status = 'blocked') as blocked,
        count(*) filter (where priority = 'urgent') as urgent,
        array_agg(id order by place) filter (where place <= ${SHOWN}) as first
      from placed group by user_id`);
    const shown = await usersOut(db, people);
    const tasks = await briefsOut(db, work.flatMap((row) => row.first));
    const workOf = new Map(work.map(({ user_id, ...row }) => [user_id, row]));
    return ok(people.map((id) => {
      const { first, ...counts } = workOf.get(id) ?? { ...NOTHING, first: [] };
      return { user: shown.get(id), ...counts, tasks: first.map((task) => tasks.get(task)) };
    }));
  },
};
