// What hangs on a task: whom it is shared with, its tags, its checklist and its milestones.
import type { ChecklistItemIn, MilestoneIn } from "../../contract/types.ts";
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import { strip } from "../../shared/text.ts";

/** Never the owner, and only people who exist. */
export async function setCollaborators(db: Db, task: { id: number; owner_id: number }, sent: readonly number[]): Promise<void> {
  const ids = sent.filter((id) => Number.isSafeInteger(id) && id !== task.owner_id);
  await db.run(sql`delete from task_collaborators where task_id = ${task.id} and not user_id = any(${ids}::bigint[])`);
  await db.run(sql`insert into task_collaborators (task_id, user_id)
    select ${task.id}, id from users where id = any(${ids}::bigint[]) order by id on conflict do nothing`);
}

export async function setTags(db: Db, id: number, sent: readonly string[]): Promise<void> {
  const tags = [...new Set(sent.map((tag) => strip(tag).toLowerCase()))].filter((tag) => tag);
  await db.run(sql`delete from task_tags where task_id = ${id} and not tag = any(${tags}::text[])`);
  await db.run(sql`insert into task_tags (task_id, tag) select ${id}, tag from unnest(${tags}::text[]) as tag on conflict do nothing`);
}

export async function replaceChecklist(db: Db, id: number, items: readonly ChecklistItemIn[]): Promise<void> {
  await db.run(sql`delete from task_checklist_items where task_id = ${id}`);
  await db.run(sql`insert into task_checklist_items (task_id, text, done, position)
    select ${id}, text, done, at - 1
    from unnest(${items.map((item) => item.text)}::text[], ${items.map((item) => item.done)}::boolean[]) with ordinality as sent (text, done, at) order by at`);
}

export async function replaceMilestones(db: Db, id: number, items: readonly MilestoneIn[]): Promise<void> {
  await db.run(sql`delete from task_milestones where task_id = ${id}`);
  await db.run(sql`insert into task_milestones (task_id, label, due_date, done)
    select ${id}, label, due_date, done
    from unnest(${items.map((item) => item.label)}::text[], ${items.map((item) => item.due_date)}::date[], ${items.map((item) => item.done)}::boolean[])
      with ordinality as sent (label, due_date, done, at) order by at`);
}
