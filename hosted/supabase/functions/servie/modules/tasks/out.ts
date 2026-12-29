// Tasks as the API writes them (schemas.TaskOut and TaskBrief).
import type { Db } from "../../shared/db.ts";
import { type UserOut, usersOut } from "../../shared/people.ts";
import { type Sql, sql } from "../../shared/sql.ts";

export type Status = "backlog" | "in_progress" | "blocked" | "done";

interface BriefRow {
  id: number;
  title: string;
  description: string;
  category: string;
  status: Status;
  priority: "low" | "normal" | "high" | "urgent";
  start_date: string | null;
  end_date: string | null;
  owner_id: number;
  approval_needed: string;
  approval_due: string | null;
  blocked_on: string;
  support_needed: string;
  raise_at_huddle: boolean;
}

export interface Task extends BriefRow {
  accesses_needed: string;
  external_stakeholders: string;
  recurring: "none" | "weekly" | "monthly" | "quarterly";
  created_at: string;
  updated_at: string;
}

export type Brief = Omit<BriefRow, "owner_id"> & { owner: UserOut };

/** The tasks with these ids, by id, without what hangs on them: for lists on other pages. */
export async function briefsOut(db: Db, ids: readonly number[]): Promise<Map<number, Brief>> {
  if (!ids.length) return new Map();
  const rows = await db.all<BriefRow>(sql`
    select id, title, description, category, status, priority, start_date, end_date, owner_id, approval_needed, approval_due,
      blocked_on, support_needed, raise_at_huddle
    from tasks where id = any(${[...new Set(ids)]}::int[])`);
  const owners = await usersOut(db, rows.map((row) => row.owner_id));
  return new Map(rows.map(({ owner_id, ...row }) => [row.id, { ...row, owner: owners.get(owner_id)! }]));
}

/** A stored moment as utcIso writes it. */
const moment = (stamp: Sql) => sql`replace(to_char(${stamp} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"'), '.000000+', '+')`;
/** One JSON object of these columns, in their order. */
const object = (columns: Sql) => sql`(select to_json(o) from (select ${columns}) o)`;

/** The tasks that `where` picks (a condition on `tasks t`), the last changed first, each as the
 * text of its JSON. Postgres writes it: 5,000 tasks would take the function most of a second. A row for
 * each, because the driver is slow to take in one value of many megabytes. */
async function tasksJson(db: Db, where: Sql): Promise<string[]> {
  const ofPicked = sql`c.task_id in (select id from picked)`;
  return await db.values<string>(sql`
    with picked as materialized (select t.* from tasks t where ${where}),
    people as materialized (
      select u.id, ${object(sql`u.id, u.email, u.full_name, u.role, u.title, u.status, u.job_title_id, j.name as job_title, u.profile_id,
        '[]'::json as positions, null as access, false as has_overrides`)} as person
      from users u left join job_titles j on j.id = u.job_title_id),
    shared as (select c.task_id, json_agg(p.person order by c.user_id) as list
      from task_collaborators c join people p on p.id = c.user_id where ${ofPicked} group by c.task_id),
    tags as (select c.task_id, json_agg(c.tag order by c.tag collate "C") as list from task_tags c where ${ofPicked} group by c.task_id),
    checklist as (select c.task_id, json_agg(${object(sql`c.id, c.text, c.done, c.position`)} order by c.position, c.id) as list
      from task_checklist_items c where ${ofPicked} group by c.task_id),
    milestones as (select c.task_id, json_agg(${object(sql`c.id, c.label, c.due_date, c.done`)} order by c.id) as list
      from task_milestones c where ${ofPicked} group by c.task_id),
    comments as (
      select c.task_id, json_agg(${object(sql`c.id, p.person as author, c.body, ${moment(sql`c.created_at`)} as created_at`)} order by c.created_at, c.id) as list
      from task_comments c join people p on p.id = c.author_id where ${ofPicked} group by c.task_id)
    select ${object(sql`t.id, t.title, t.description, t.category, t.status, t.priority, t.start_date, t.end_date, p.person as owner,
        t.approval_needed, t.approval_due, t.blocked_on, t.support_needed, t.accesses_needed, t.external_stakeholders, t.raise_at_huddle, t.recurring,
        ${moment(sql`t.created_at`)} as created_at, ${moment(sql`t.updated_at`)} as updated_at, coalesce(shared.list, '[]') as collaborators,
        coalesce(tags.list, '[]') as tags, coalesce(checklist.list, '[]') as checklist, coalesce(milestones.list, '[]') as milestones,
        coalesce(comments.list, '[]') as comments`)}::text
    from picked t join people p on p.id = t.owner_id left join shared on shared.task_id = t.id left join tags on tags.task_id = t.id
      left join checklist on checklist.task_id = t.id left join milestones on milestones.task_id = t.id left join comments on comments.task_id = t.id
    order by t.updated_at desc, t.id desc`);
}

/** The answer with all the tasks that `where` picks; the function does not read their text. */
export const listOfTasks = async (db: Db, where: Sql): Promise<Response> =>
  new Response(`{"success":true,"data":[${(await tasksJson(db, where)).join()}],"error":null}`, { headers: { "content-type": "application/json" } });

/** One task as it is now, whoever asks: the answer to a change that its caller was allowed to make,
 * even one that took the task out of their sight. */
export const taskOut = async (db: Db, id: number): Promise<unknown> => JSON.parse((await tasksJson(db, sql`t.id = ${id}`))[0]);
