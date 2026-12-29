// backend/app/routes/huddles.py
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { after } from "./after.ts";
import { agenda } from "./agenda.ts";
import { allHuddles, type Huddle, huddleOut, huddleToChange } from "./out.ts";

export const routes: Routes = {
  "GET /api/huddles": async ({ db, user }) => ok(await allHuddles(db, user)),

  "POST /api/huddles": async ({ db, user, body }) => {
    const { id } = await db.insert<Huddle>("huddles", { title: body.title, scheduled_for: body.scheduled_for, created_by_id: user.id });
    await logAction(db, user.id, "create_huddle", "huddle", id);
    return ok(await huddleOut(db, id, user));
  },

  "GET /api/huddles/{huddle_id}": async ({ db, user, path }) => ok(await huddleOut(db, path.huddle_id, user)),

  "POST /api/huddles/{huddle_id}/status": async ({ db, user, path, query }) => {
    const { id } = await huddleToChange(db, path.huddle_id);
    await db.run(sql`update huddles set status = ${query.new_status} where id = ${id}`);
    await logAction(db, user.id, "huddle_status", "huddle", id, { status: query.new_status });
    return ok(await huddleOut(db, id, user));
  },

  ...agenda,
  ...after,
};
