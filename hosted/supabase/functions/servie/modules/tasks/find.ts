// Which tasks a caller sees, and which they may change.
import { atLeast, type Grants, taskVisible, visibleUserIds } from "../../shared/access.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import type { User } from "../../shared/people.ts";
import { type Sql, sql } from "../../shared/sql.ts";
import type { Task } from "./out.ts";

export type Asking = { db: Db; user: User; access: Grants };

/** The condition on `tasks t` for the tasks that the caller sees. */
export const visibleTo = async ({ db, user, access }: Asking): Promise<Sql> =>
  taskVisible(await visibleUserIds(db, user, "tasks", access));

async function find(asking: Asking, id: number, lock: Sql): Promise<Task> {
  const task = await asking.db.one<Task>(sql`select t.* from tasks t where t.id = ${id} and ${await visibleTo(asking)} ${lock}`);
  // the same for one that is hidden and one that does not exist
  return task ?? refuse(404, "Task not found");
}

export const taskToRead = (asking: Asking, id: number): Promise<Task> => find(asking, id, sql``);

/** The task, held until the transaction ends, so that of two changes the second sees the first. */
export const taskToDelete = (asking: Asking, id: number): Promise<Task> => find(asking, id, sql`for update of t`);

/** The same for its owner, those it is shared with, and whoever manages tasks. */
export async function taskToChange(asking: Asking, id: number): Promise<Task> {
  const { db, user, access } = asking;
  const task = await find(asking, id, sql`for no key update of t`);
  if (task.owner_id === user.id || atLeast(access.tasks, "manage")) return task;
  const shared = await db.value(sql`select 1 from task_collaborators where task_id = ${id} and user_id = ${user.id}`);
  return shared ? task : refuse(403, "You can't edit this task. Ask its owner to share it with you");
}
