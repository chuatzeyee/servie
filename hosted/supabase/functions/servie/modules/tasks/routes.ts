// backend/app/routes/tasks.py
import { atLeast } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import { clock } from "../../shared/clock.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { checkListed } from "../../shared/lists.ts";
import { notifyMentions, notifyTaskPeople, push } from "../../shared/notify.ts";
import { usersOut } from "../../shared/people.ts";
import { and, sql } from "../../shared/sql.ts";
import { strip } from "../../shared/text.ts";
import { utcIso } from "../../shared/time.ts";
import { dropUnlisted } from "./category.ts";
import { dependencies } from "./dependencies.ts";
import { taskToChange, taskToDelete, taskToRead, visibleTo } from "./find.ts";
import { listOfTasks, type Task, taskOut } from "./out.ts";
import { replaceChecklist, replaceMilestones, setCollaborators, setTags } from "./parts.ts";
import { moved } from "./status.ts";

const HISTORY = 50;
/** The fields of a task that may be empty; null for any other is refused. */
const MAY_BE_NULL = new Set(["start_date", "end_date", "approval_due"]);

export const routes: Routes = {
  "POST /api/tasks": async ({ db, user, body }) => {
    const { collaborator_ids, tags, checklist, milestones, ...fields } = body;
    const task = await db.insert<Task>("tasks", {
      ...fields, title: strip(body.title), category: body.category ?? "other", owner_id: user.id,
    });
    await setCollaborators(db, task, collaborator_ids);
    await setTags(db, task.id, tags);
    await replaceChecklist(db, task.id, checklist);
    await replaceMilestones(db, task.id, milestones);
    if (body.category === null) await dropUnlisted(db, task);
    else if (body.category) await checkListed(db, "category", body.category);
    await logAction(db, user.id, "create_task", "task", task.id);
    // when it became blocked counts from here (shared/automations.ts)
    if (task.status !== "backlog") await logAction(db, user.id, "task_status", "task", task.id, { status: task.status });
    for (const id of await db.values<number>(sql`select user_id from task_collaborators where task_id = ${task.id} order by user_id`)) {
      await push(db, id, "assigned", `${user.full_name} added you to: ${task.title}`, { taskId: task.id, actorId: user.id });
    }
    return ok(await taskOut(db, task.id));
  },

  "GET /api/tasks": async (c) => {
    const { db, query } = c;
    const { owner_id, involving, category, status_, tag, overdue, huddle_flag, q } = query;
    const where = [await visibleTo(c)];
    if (owner_id !== null) where.push(sql`t.owner_id = ${owner_id}`);
    if (involving !== null) {
      where.push(sql`t.owner_id = ${involving} or exists (select 1 from task_collaborators c where c.task_id = t.id and c.user_id = ${involving})`);
    }
    if (category !== null) where.push(sql`t.category = ${category}`);
    if (status_ !== null) where.push(sql`t.status = ${status_}`);
    if (tag) where.push(sql`exists (select 1 from task_tags g where g.task_id = t.id and g.tag = ${tag.toLowerCase()})`);
    if (overdue) where.push(sql`t.end_date < ${(await clock(db)).today} and t.status <> 'done'`);
    if (huddle_flag) where.push(sql`t.raise_at_huddle`);
    if (q) where.push(sql`t.title ilike ${`%${q}%`}`);
    return await listOfTasks(db, and(where));
  },

  "GET /api/tasks/tags": async (c) =>
    ok(await c.db.values<string>(sql`select distinct g.tag from task_tags g join tasks t on t.id = g.task_id where ${await visibleTo(c)} order by g.tag`)),

  "GET /api/tasks/{task_id}": async (c) => ok(await taskOut(c.db, (await taskToRead(c, c.path.task_id)).id)),

  "PATCH /api/tasks/{task_id}": async (c) => {
    const { db, user, body } = c;
    const before = await taskToChange(c, c.path.task_id);
    const { collaborator_ids, tags, ...fields } = body;
    const empty = Object.entries(fields).find(([name, value]) => value === null && !MAY_BE_NULL.has(name));
    if (empty) refuse(422, `${empty[0]} cannot be null`);
    // a save that changes nothing leaves the task's place in the list
    const changes = Object.fromEntries(Object.entries(fields).filter(([name, value]) => value !== before[name as keyof Task]));
    const task = Object.keys(changes).length
      ? (await db.update<Task>("tasks", before.id, { ...changes, updated_at: sql`clock_timestamp()` }))!
      : before;
    if (task.category && task.category !== before.category) await checkListed(db, "category", task.category);
    if (collaborator_ids) await setCollaborators(db, task, collaborator_ids);
    if (tags) await setTags(db, task.id, tags);
    await logAction(db, user.id, "update_task", "task", task.id, { fields: Object.keys(fields).sort() });
    await moved(db, task, before.status, user);
    return ok(await taskOut(db, task.id));
  },

  "PATCH /api/tasks/{task_id}/status": async (c) => {
    const { db, user, body } = c;
    const before = await taskToChange(c, c.path.task_id);
    if (body.status !== before.status) {
      const task = await db.update<Task>("tasks", before.id, { status: body.status, updated_at: sql`clock_timestamp()` });
      await moved(db, task!, before.status, user);
    }
    return ok(await taskOut(db, before.id));
  },

  "DELETE /api/tasks/{task_id}": async (c) => {
    const { db, user, access } = c;
    const task = await taskToDelete(c, c.path.task_id);
    if (task.owner_id !== user.id && !atLeast(access.tasks, "manage")) refuse(403, "Only the owner or a manager can delete this task");
    await logAction(db, user.id, "delete_task", "task", task.id, { title: task.title });
    await db.run(sql`delete from tasks where id = ${task.id}`);
    return ok();
  },

  "POST /api/tasks/{task_id}/comments": async (c) => {
    const { db, user, body } = c;
    const task = await taskToChange(c, c.path.task_id);
    const { id, created_at } = await db.insert<{ id: number; created_at: string }>("task_comments", { task_id: task.id, author_id: user.id, body: body.body });
    await notifyTaskPeople(db, task, "comment", `${user.full_name} commented on: ${task.title}`, user);
    await notifyMentions(db, body.body, task, user);
    return ok({ id, author: (await usersOut(db, [user.id])).get(user.id), body: body.body, created_at: utcIso(created_at) });
  },

  "PUT /api/tasks/{task_id}/checklist": async (c) => {
    const task = await taskToChange(c, c.path.task_id);
    await replaceChecklist(c.db, task.id, c.body);
    return ok(await taskOut(c.db, task.id));
  },

  "PUT /api/tasks/{task_id}/milestones": async (c) => {
    const task = await taskToChange(c, c.path.task_id);
    await replaceMilestones(c.db, task.id, c.body);
    return ok(await taskOut(c.db, task.id));
  },

  "GET /api/tasks/{task_id}/activity": async (c) => {
    const { db, path } = c;
    await taskToRead(c, path.task_id);
    const rows = await db.all<{ id: number; action: string; actor_id: number | null; detail: string; at: string }>(sql`
      select id, action, actor_id, detail, at from audit_logs where entity_type = 'task' and entity_id = ${path.task_id}
      order by at desc, id desc limit ${HISTORY}`);
    const actors = await usersOut(db, rows.map((row) => row.actor_id));
    return ok(rows.map(({ id, action, actor_id, detail, at }) => ({ id, action, actor: actors.get(actor_id ?? 0) ?? null, detail, at: utcIso(at) })));
  },

  ...dependencies,
};
