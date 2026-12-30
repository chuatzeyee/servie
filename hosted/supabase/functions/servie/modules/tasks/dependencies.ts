// Which task waits for which: `task_id` is blocked by `depends_on_id`.
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { oneAtATime } from "../../shared/lists.ts";
import { taskToChange, taskToRead, visibleTo } from "./find.ts";
import { briefsOut } from "./out.ts";

export const dependencies: Routes = {
  "GET /api/tasks/{task_id}/dependencies": async (c) => {
    const { db, path } = c;
    await taskToRead(c, path.task_id);
    // a linked task that the caller may not see is left out
    const links = await db.all<{ id: number; task_id: number; depends_on_id: number }>(sql`
      select d.id, d.task_id, d.depends_on_id from task_dependencies d
      join tasks t on t.id = case when d.task_id = ${path.task_id} then d.depends_on_id else d.task_id end
      where (d.task_id = ${path.task_id} or d.depends_on_id = ${path.task_id}) and ${await visibleTo(c)} order by d.id`);
    const before = links.filter((link) => link.task_id === path.task_id);
    const after = links.filter((link) => link.task_id !== path.task_id);
    const tasks = await briefsOut(db, [...before.map((link) => link.depends_on_id), ...after.map((link) => link.task_id)]);
    return ok({
      blocked_by: before.map((link) => ({ id: link.id, depends_on: tasks.get(link.depends_on_id) })),
      blocks: after.map((link) => ({ id: link.id, task: tasks.get(link.task_id) })),
    });
  },

  "POST /api/tasks/{task_id}/dependencies": async (c) => {
    const { db, user, path, body } = c;
    await taskToChange(c, path.task_id);
    const on = body.depends_on_id;
    if (on === path.task_id) refuse(400, "A task cannot depend on itself");
    if (!await db.value(sql`select 1 from tasks t where t.id = ${on} and ${await visibleTo(c)}`)) refuse(404, "Dependency task not found");
    // two that are added together could close a loop that neither sees
    await oneAtATime(db, "dependencies");
    if (await db.value(sql`select 1 from task_dependencies where task_id = ${path.task_id} and depends_on_id = ${on}`)) {
      refuse(409, "This task already depends on that one");
    }
    const loop = await db.value(sql`
      with recursive needed (id) as (
        select ${on}::int union select d.depends_on_id from task_dependencies d join needed on d.task_id = needed.id)
      select 1 from needed where id = ${path.task_id}`);
    if (loop) refuse(400, "That would make the tasks wait for each other. Choose another task");
    await db.insert("task_dependencies", { task_id: path.task_id, depends_on_id: on });
    await logAction(db, user.id, "add_dependency", "task", path.task_id, { on });
    return ok();
  },

  "DELETE /api/tasks/{task_id}/dependencies/{dependency_id}": async (c) => {
    const { db, user, path } = c;
    await taskToChange(c, path.task_id);
    const on = await db.value<number>(
      sql`delete from task_dependencies where id = ${path.dependency_id} and task_id = ${path.task_id} returning depends_on_id`);
    if (on === undefined) refuse(404, "Dependency not found");
    await logAction(db, user.id, "remove_dependency", "task", path.task_id, { on });
    return ok();
  },
};
