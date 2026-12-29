// backend/app/routes/settings.py
import { ALWAYS_ON, lockAccess, MODULES } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import { BRAND } from "../../shared/brand.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { type SettingKey, type Settings, settings, setSetting } from "../../shared/settings.ts";
import { sql } from "../../shared/sql.ts";

async function payload(db: Db): Promise<Record<string, unknown>> {
  const logo = await db.value(sql`select 1 from org_logo`);
  return { ...await settings(db), logo_uploaded: logo !== undefined, approval_optional: false };
}

/** Python's == on the values a setting can have. */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function check(db: Db, changes: Partial<Settings>): Promise<void> {
  if (changes.approval_required === false) {
    refuse(422, `New accounts always wait for approval: ${BRAND} cannot check that an email address belongs to the person who registers with it.`);
  }
  if (changes.modules_off?.some((module) => ALWAYS_ON.has(module) || !(MODULES as string[]).includes(module))) {
    refuse(422, "modules_off can only name real modules, and never home or admin");
  }
  const profile = changes.default_profile_id;
  if (profile !== undefined) await lockAccess(db);  // a profile that is being deleted at this moment
  if (profile !== undefined && await db.value(sql`select 1 from access_profiles where id = ${profile}`) === undefined) {
    refuse(422, "default_profile_id does not exist");
  }
}

export const routes: Routes = {
  "GET /api/settings": async ({ db }) => ok(await payload(db)),

  "PATCH /api/settings": async ({ db, user, body }) => {
    const empty = Object.entries(body).find(([, value]) => value === null);
    if (empty) refuse(422, `${empty[0]} cannot be null`);
    const changes = body as Partial<Settings>;
    await check(db, changes);
    const before = await settings(db);
    for (const key of Object.keys(changes) as SettingKey[]) {
      if (same(changes[key], before[key])) continue;
      await setSetting(db, key, changes[key]!);
      await logAction(db, user.id, "setting_update", "setting", null, { before: { [key]: before[key] }, after: { [key]: changes[key] } });
    }
    return ok(await payload(db));
  },
};
