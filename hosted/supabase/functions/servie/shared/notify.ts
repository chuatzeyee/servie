// Notifications (backend/app/notify.py).
import { seesTask } from "./access.ts";
import type { Db } from "./db.ts";
import type { User } from "./people.ts";
import { sql } from "./sql.ts";

export type NotificationKind =
  | "mention" | "assigned" | "status_change" | "approval_due" | "stale_blocked" | "request_new" | "comment" | "ticket_digest";
type About = { taskId?: number | null; actorId?: number | null };
type Named = { id: number; title: string; owner_id: number };

const MENTION = /(?:^|(?<=[\s(,]))@([A-Za-z][\p{L}\p{N}_.-]*[A-Za-z0-9])/gu;
const MAX_MENTIONS = 10;

/** Tells one person something; never about what they did themselves. */
export async function push(db: Db, userId: number, kind: NotificationKind, text: string, { taskId = null, actorId = null }: About = {}): Promise<void> {
  if (actorId === userId) return;
  await db.insert("notifications", { user_id: userId, kind, text: [...text].slice(0, 500).join(""), task_id: taskId, actor_id: actorId });
}

/** @alex or @alex.morgan in a comment tells everyone of that name who may see the task. */
export async function notifyMentions(db: Db, body: string, task: Named, actor: User): Promise<void> {
  const handles = [...new Set([...body.matchAll(MENTION)].map((match) => match[1].toLowerCase()))].slice(0, MAX_MENTIONS);
  if (!handles.length) return;
  const named = await db.all<User>(sql`select * from users
    where lower(split_part(btrim(full_name), ' ', 1)) = any(${handles}) or lower(split_part(email, '@', 1)) = any(${handles}) order by id`);
  for (const person of named) {
    if (await seesTask(db, person, task.id)) {
      await push(db, person.id, "mention", `${actor.full_name} mentioned you on: ${task.title}`, { taskId: task.id, actorId: actor.id });
    }
  }
}

/** Tells the task's owner, unless `includeOwner` is false, and everybody it is shared with. */
export async function notifyTaskPeople(db: Db, task: Named, kind: NotificationKind, text: string, actor: User, includeOwner = true): Promise<void> {
  const shared = await db.values<number>(sql`select user_id from task_collaborators where task_id = ${task.id} order by user_id`);
  const people = new Set([...(includeOwner ? [task.owner_id] : []), ...shared]);
  for (const id of people) await push(db, id, kind, text, { taskId: task.id, actorId: actor.id });
}
