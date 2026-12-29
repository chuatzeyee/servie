// backend/app/routes/notifications.py. The worked example of hosted/README.md.
import { sweep } from "../../shared/automations.ts";
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";
import { usersOut } from "../../shared/people.ts";
import { sql } from "../../shared/sql.ts";
import { utcIso } from "../../shared/time.ts";

const SHOWN = 50;

interface Notification {
  id: number;
  kind: string;
  text: string;
  task_id: number | null;
  actor_id: number | null;
  read_at: string | null;
  created_at: string;
}

export const routes: Routes = {
  "GET /api/notifications": async ({ db, user, query }) => {
    const rows = await db.all<Notification>(sql`
      select id, kind, text, task_id, actor_id, read_at, created_at from notifications
      where user_id = ${user.id} and (read_at is null or not ${query.unread_only}::boolean)
      order by created_at desc limit ${SHOWN}`);
    const actors = await usersOut(db, rows.map((row) => row.actor_id));
    const items = rows.map(({ actor_id, ...row }) => ({
      id: row.id,
      kind: row.kind,
      text: row.text,
      task_id: row.task_id,
      actor: actors.get(actor_id ?? 0) ?? null,
      read_at: utcIso(row.read_at),
      created_at: utcIso(row.created_at),
    }));
    const unread = await db.value<number>(sql`select count(*) from notifications where user_id = ${user.id} and read_at is null`);
    return ok({ items, unread });
  },

  "POST /api/notifications/read-all": async ({ db, user }) => {
    await db.run(sql`update notifications set read_at = now() where user_id = ${user.id} and read_at is null`);
    return ok();
  },

  "POST /api/notifications/{notification_id}/read": async ({ db, user, path }) => {
    // somebody else's changes nothing, and is not told apart
    await db.run(sql`update notifications set read_at = now() where id = ${path.notification_id} and user_id = ${user.id}`);
    return ok();
  },

  "POST /api/notifications/sweep": async ({ db }) => ok(await sweep(db)),
};
