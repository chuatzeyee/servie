// What follows when a task moves: the history, the people told, and the next one of a recurring task
// (backend/app/routes/tasks.py and rule R1 of backend/app/automations.py).
import { detailText, logAction } from "../../shared/audit.ts";
import { clock } from "../../shared/clock.ts";
import type { Db } from "../../shared/db.ts";
import { notifyTaskPeople, push } from "../../shared/notify.ts";
import type { User } from "../../shared/people.ts";
import { type Sql, sql } from "../../shared/sql.ts";
import { dropUnlisted } from "./category.ts";
import type { Status, Task } from "./out.ts";

const STEPS = { weekly: "7 days", monthly: "1 month", quarterly: "3 months" };

/** `task` is as it is after the change. */
export async function moved(db: Db, task: Task, previous: Status, user: User): Promise<void> {
  if (task.status === previous) return;
  await logAction(db, user.id, "task_status", "task", task.id, { status: task.status });
  await notifyTaskPeople(db, task, "status_change", `${user.full_name} moved '${task.title}' to ${task.status.replace("_", " ")}`, user);
  if (task.status === "done") await planNext(db, task);
}

/** The next one of a recurring task that is done, once only: also when it is opened and done again. */
async function planNext(db: Db, task: Task): Promise<void> {
  if (task.recurring === "none") return;
  const from = { from: task.id };
  if (await db.value(sql`select 1 from audit_logs where action = 'recurring_spawn' and entity_type = 'task' and detail = ${detailText(from)}`)) return;
  // Postgres moves 31 January to 28 February, as the self-hosted server does
  const later = (day: Sql) => sql`(${day} + ${STEPS[task.recurring as keyof typeof STEPS]}::interval)::date`;
  const next = (await db.one<Task>(sql`
    insert into tasks (title, description, category, priority, start_date, end_date, owner_id, approval_needed, approval_due,
      support_needed, accesses_needed, external_stakeholders, recurring)
    select title, description, category, priority, coalesce(${later(sql`start_date`)}, ${(await clock(db)).today}::date), ${later(sql`end_date`)},
      owner_id, approval_needed, ${later(sql`approval_due`)}, support_needed, accesses_needed, external_stakeholders, recurring
    from tasks where id = ${task.id} returning *`))!;
  await db.run(sql`insert into task_collaborators (task_id, user_id) select ${next.id}, user_id from task_collaborators where task_id = ${task.id}`);
  await db.run(sql`insert into task_tags (task_id, tag) select ${next.id}, tag from task_tags where task_id = ${task.id}`);
  await db.run(sql`insert into task_checklist_items (task_id, text, position)
    select ${next.id}, text, position from task_checklist_items where task_id = ${task.id} order by position, id`);
  await db.run(sql`insert into task_milestones (task_id, label, due_date)
    select ${next.id}, label, ${later(sql`due_date`)} from task_milestones where task_id = ${task.id} order by id`);
  await dropUnlisted(db, next);
  await logAction(db, null, "recurring_spawn", "task", next.id, from);
  await push(db, task.owner_id, "status_change", `Recurring task scheduled again: ${task.title}`, { taskId: next.id });
}
