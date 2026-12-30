// The access profiles.
import type { Module } from "../../contract/types.ts";
import { assertAdminRemains, type Grant, lockAccess, MODULES } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { settings } from "../../shared/settings.ts";
import { sql } from "../../shared/sql.ts";
import { noGrant, noGrants, readGrants } from "./grants.ts";

type Profile = { id: number; name: string };
type ProfileOut = Profile & { user_count: number; grants: Record<Module, Grant> };

async function profilesOut(db: Db, profiles: readonly Profile[]): Promise<ProfileOut[]> {
  const ids = profiles.map((profile) => profile.id);
  const rows = await db.all<Grant & { profile_id: number; module: Module }>(
    sql`select profile_id, module, level, scope from profile_grants where profile_id = any(${ids}::int[]) and module = any(${MODULES}::text[])`);
  const counts = await db.all<{ profile_id: number; n: number }>(
    sql`select profile_id, count(*) as n from users where profile_id = any(${ids}::int[]) group by profile_id`);
  return profiles.map(({ id, name }) => {
    const own = rows.filter((row) => row.profile_id === id).map(({ module, level, scope }) => [module, { level, scope }]);
    return { id, name, user_count: counts.find((c) => c.profile_id === id)?.n ?? 0, grants: { ...noGrants(), ...Object.fromEntries(own) } };
  });
}

const profileOut = async (db: Db, profile: Profile) => (await profilesOut(db, [profile]))[0];

export async function profileOf(db: Db, id: number): Promise<Profile> {
  return await db.one<Profile>(sql`select id, name from access_profiles where id = ${id}`) ?? refuse(404, "Profile not found");
}

async function saveGrant(db: Db, profileId: number, module: Module, { level, scope }: Grant): Promise<void> {
  await db.run(sql`insert into profile_grants (profile_id, module, level, scope) values (${profileId}, ${module}, ${level}, ${scope})
                   on conflict (org_id, profile_id, module) do update set level = excluded.level, scope = excluded.scope`);
}

export const profileRoutes: Routes = {
  "GET /api/access/profiles": async ({ db }) =>
    ok(await profilesOut(db, await db.all<Profile>(sql`select id, name from access_profiles order by id`))),

  "POST /api/access/profiles": async ({ db, user, body }) => {
    await lockAccess(db);
    const grants = body.copy_from === null ? noGrants() : (await profileOut(db, await profileOf(db, body.copy_from))).grants;
    const profile = await db.insert<Profile>("access_profiles", { name: body.name });
    for (const module of MODULES) await saveGrant(db, profile.id, module, grants[module]);
    const after = await profileOut(db, profile);
    await logAction(db, user.id, "profile_create", "profile", profile.id, { before: null, after });
    return ok(after);
  },

  "PATCH /api/access/profiles/{profile_id}": async ({ db, user, path, body }) => {
    await lockAccess(db);
    const profile = await profileOf(db, path.profile_id);
    const before = await profileOut(db, profile);
    const name = body.name ?? profile.name;
    if (name !== profile.name) await db.update("access_profiles", profile.id, { name });
    for (const [module, { level, scope }] of readGrants(body.grants ?? {})) {
      // a scope that was not sent stays as it is, and a module new to the profile starts with "everyone"
      const kept = before.grants[module].scope ?? noGrant(module).scope;
      await saveGrant(db, profile.id, module, { level, scope: scope ?? kept });
    }
    await assertAdminRemains(db, user);
    const after = await profileOut(db, { id: profile.id, name });
    await logAction(db, user.id, "profile_update", "profile", profile.id, { before, after });
    return ok(after);
  },

  "DELETE /api/access/profiles/{profile_id}": async ({ db, user, path }) => {
    await lockAccess(db);
    const profile = await profileOf(db, path.profile_id);
    const before = await profileOut(db, profile);
    if (before.user_count) refuse(409, "People still have this profile. Give them another one first");
    if ((await settings(db)).default_profile_id === profile.id) refuse(409, "This is the default profile for new joiners. Choose another default first");
    await db.run(sql`delete from access_profiles where id = ${profile.id}`);
    await logAction(db, user.id, "profile_delete", "profile", profile.id, { before, after: null });
    return ok();
  },
};
