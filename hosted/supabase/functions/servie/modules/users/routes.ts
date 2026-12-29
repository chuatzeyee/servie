// backend/app/routes/users.py. People come in by e-mail (modules/organisations): there are no passwords,
// and "approve" is what gives a disabled account back.
import { assertAdminRemains, atLeast, lockAccess } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { isConflict, ok, refuse } from "../../shared/errors.ts";
import { type User, usersOut } from "../../shared/people.ts";
import { settings } from "../../shared/settings.ts";
import { sql } from "../../shared/sql.ts";
import { fullUsersOut, ownPage, personOf } from "./out.ts";

const STATUSES = ["pending", "active", "disabled"];

const plain = async (db: Db, id: number) => (await usersOut(db, [id])).get(id);

const existing = async (db: Db, id: number | null) =>
  id === null ? null : await db.value<number>(sql`select id from access_profiles where id = ${id}`) ?? null;

const joiners = async (db: Db) => existing(db, (await settings(db)).default_profile_id);

export const routes: Routes = {
  "GET /api/users/me": async ({ db, user, access }) => ok(await ownPage(db, user.id, access)),

  /** For everybody signed in, who choose colleagues from it: nobody's access is in it, and only an
   * administrator sees the accounts that are not active, the profiles and who has exceptions. */
  "GET /api/users": async ({ db, access, query }) => {
    const wanted = query.status_filter || null;
    if (wanted !== null && !STATUSES.includes(wanted)) refuse(400, "Unknown status filter");
    const admin = atLeast(access.admin, "manage");
    const ids = await db.values<number>(sql`
      select id from users where (${wanted}::text is null or status::text = ${wanted}) and (${admin}::boolean or status = 'active')
      order by full_name, id`);
    const people = await fullUsersOut(db, ids);
    return ok(admin ? people : people.map(({ profile_id: _profile, has_overrides: _overrides, ...person }) => person));
  },

  "POST /api/users/{user_id}/approve": async ({ db, user, path, body }) => {
    await lockAccess(db);
    const target = await personOf(db, path.user_id);
    // the one asked for, else the one they have, else the one for new people
    const profile_id = await existing(db, body.profile_id ?? target.profile_id) ?? await joiners(db);
    await db.update("users", target.id, { status: "active", profile_id });
    await assertAdminRemains(db, user);
    await logAction(db, user.id, "approve_user", "user", target.id, {
      before: { status: target.status, profile_id: target.profile_id },
      after: { status: "active", profile_id },
    });
    return ok(await plain(db, target.id));
  },

  "PATCH /api/users/{user_id}": async ({ db, user, path, body }) => {
    const target = await personOf(db, path.user_id);
    const title = body.job_title_id ?? null;
    if (title !== null && await db.value(sql`select 1 from job_titles where id = ${title}`) === undefined) {
      refuse(400, "Unknown job title");
    }
    await db.update("users", target.id, body);
    await logAction(db, user.id, "update_user", "user", target.id, { fields: Object.keys(body).sort() });
    return ok(await plain(db, target.id));
  },

  "DELETE /api/users/{user_id}": async ({ db, user, path }) => {
    await lockAccess(db);
    const target = await personOf(db, path.user_id);
    if (target.id === user.id) refuse(400, "Cannot delete your own account");
    try {
      await db.attempt(async () => {
        // the history stays, without a name to it: else nobody who ever did anything could be deleted
        await db.run(sql`update audit_logs set actor_id = null where actor_id = ${target.id}`);
        await db.run(sql`delete from users where id = ${target.id}`);
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
      refuse(409, "This account has linked records (tasks, issuances, audit history). Deactivate it instead.");
    }
    await assertAdminRemains(db, user);
    await logAction(db, user.id, "delete_user", "user", target.id, { name: target.full_name });
    return ok();
  },

  "POST /api/users/{user_id}/disable": async ({ db, user, path }) => {
    await lockAccess(db);
    const target = await personOf(db, path.user_id);
    if (target.id === user.id) refuse(400, "Cannot disable your own account");
    await db.update("users", target.id, { status: "disabled" });
    await assertAdminRemains(db, user);
    await logAction(db, user.id, "disable_user", "user", target.id);
    return ok(await plain(db, target.id));
  },
};
