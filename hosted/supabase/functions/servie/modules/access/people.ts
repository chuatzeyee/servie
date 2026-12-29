// One person's access: their profile and their own exceptions.
import type { Module } from "../../contract/types.ts";
import { accessOf, assertAdminRemains, lockAccess, MODULES } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok } from "../../shared/errors.ts";
import type { User } from "../../shared/people.ts";
import { sql } from "../../shared/sql.ts";
import { personOf } from "../users/out.ts";
import { type Fields, readOverrides } from "./grants.ts";
import { profileOf } from "./profiles.ts";

async function overridesOf(db: Db, userId: number): Promise<Record<string, Fields>> {
  const rows = await db.all<Fields & { module: Module }>(
    sql`select module, level, scope from user_overrides where user_id = ${userId} and module = any(${MODULES}::text[]) order by module`);
  return Object.fromEntries(rows.map(({ module, level, scope }) => [module, { level, scope }]));
}

const accessOut = async (db: Db, person: User) => ({
  profile_id: person.profile_id,
  overrides: await overridesOf(db, person.id),
  effective: await accessOf(db, person),
});

export const peopleRoutes: Routes = {
  "GET /api/access/users/{user_id}": async ({ db, path }) => ok(await accessOut(db, await personOf(db, path.user_id))),

  "PUT /api/access/users/{user_id}/profile": async ({ db, user, path, body }) => {
    await lockAccess(db);
    const target = await personOf(db, path.user_id);
    const profile = await profileOf(db, body.profile_id);
    const changed = await db.update<User>("users", target.id, { profile_id: profile.id });
    await assertAdminRemains(db, user);
    await logAction(db, user.id, "user_set_profile", "user", target.id,
      { before: { profile_id: target.profile_id }, after: { profile_id: profile.id } });
    return ok(await accessOut(db, changed!));
  },

  "PUT /api/access/users/{user_id}/overrides": async ({ db, user, path, body }) => {
    await lockAccess(db);
    const target = await personOf(db, path.user_id);
    const before = await overridesOf(db, target.id);
    const wanted = readOverrides(body.overrides);
    await db.run(sql`delete from user_overrides where user_id = ${target.id} and module = any(${MODULES}::text[])`);
    for (const [module, { level, scope }] of wanted) await db.insert("user_overrides", { user_id: target.id, module, level, scope });
    await assertAdminRemains(db, user);
    await logAction(db, user.id, "override_set", "user", target.id, { before, after: Object.fromEntries(wanted) });
    return ok(await accessOut(db, target));
  },
};
