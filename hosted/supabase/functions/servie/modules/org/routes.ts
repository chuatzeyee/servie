// backend/app/routes/org.py
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { type Team, teamsOut, type Title, titleOf } from "./read.ts";
import { roleRoutes, teamRoutes } from "./teams.ts";

const titles = (db: Db) => db.all<Title>(sql`select id, name, sort from job_titles order by sort, id`);

export const routes: Routes = {
  ...teamRoutes,
  ...roleRoutes,

  "GET /api/org": async ({ db }) =>
    ok({ titles: await titles(db), teams: await teamsOut(db, await db.all<Team>(sql`select id, name, leader_id from teams order by id`)) }),

  "POST /api/org/titles": async ({ db, user, body }) => {
    const sort = (await db.value<number>(sql`select coalesce(max(sort) + 1, 0) from job_titles`))!;
    const { id, name } = await db.insert<Title>("job_titles", { name: body.name, sort });
    await logAction(db, user.id, "org_create_title", "title", id, { before: null, after: { name, sort } });
    return ok({ id, name, sort });
  },

  "PATCH /api/org/titles/{title_id}": async ({ db, user, path, body }) => {
    const { id, ...before } = await titleOf(db, path.title_id);
    await db.update("job_titles", id, body);
    await logAction(db, user.id, "org_update_title", "title", id, { before, after: body });
    return ok(await titleOf(db, id));
  },

  "DELETE /api/org/titles/{title_id}": async ({ db, user, path }) => {
    const { id, ...before } = await titleOf(db, path.title_id);
    if (await db.value(sql`select 1 from users where job_title_id = ${id} limit 1`) !== undefined) refuse(409, "Someone still has this job title. Give them another one first");
    await db.run(sql`delete from job_titles where id = ${id}`);
    await logAction(db, user.id, "org_delete_title", "title", id, { before, after: null });
    return ok();
  },

  "PUT /api/org/titles/order": async ({ db, user, body }) => {
    const before = Object.fromEntries((await titles(db)).map(({ id, sort }) => [id, sort]));
    const sent = new Set(body.ids);
    if (sent.size !== Object.keys(before).length || !body.ids.every((id) => id in before)) {
      refuse(400, "ids must match every existing job title exactly once");
    }
    await db.run(sql`update job_titles j set sort = o.place - 1
                     from (select id, max(place) as place from unnest(${body.ids}::int[]) with ordinality as t(id, place) group by id) o
                     where o.id = j.id`);
    await logAction(db, user.id, "org_reorder_titles", "title", null, { before, after: { ...body.ids } });
    return ok(await titles(db));
  },
};
