// The settings that Admin edits (backend/app/app_settings.py): the stored value, else the starter one.
// Read them only through here.
import values from "../contract/values.json" with { type: "json" };
import type { SettingsPatch } from "../contract/types.ts";
import type { Db } from "./db.ts";
import { sql } from "./sql.ts";

export type Settings = { [K in keyof SettingsPatch]-?: NonNullable<SettingsPatch[K]> };
export type SettingKey = keyof Settings;

const KEYS = values.settings_keys as SettingKey[];
const KEPT = "settings";
const DEFAULTS = {
  ...Object.fromEntries(Object.entries(values.org_defaults).filter(([key]) => (KEYS as string[]).includes(key))),
  approval_required: true,
  session_hours: 12,
  default_profile_id: null,
  modules_off: [],
} as unknown as Settings;
const switchable = values.modules.filter((module) => !values.always_on.includes(module));

/** Every setting's value. Read once for each request, and again after a change. */
export async function settings(db: Db): Promise<Settings> {
  if (!db.kept.has(KEPT)) {
    const rows = await db.all<{ key: string; value: string }>(sql`select key, value from app_settings where key = any(${KEYS})`);
    const stored = Object.fromEntries(rows.map(({ key, value }) => [key, JSON.parse(value)]));
    const off = (stored.modules_off ?? []).filter((module: string) => switchable.includes(module));
    // whatever was saved: only an administrator lets somebody in
    db.kept.set(KEPT, { ...DEFAULTS, ...stored, modules_off: off, approval_required: true });
  }
  return db.kept.get(KEPT) as Settings;
}

export async function setSetting<K extends SettingKey>(db: Db, key: K, value: Settings[K]): Promise<void> {
  await db.run(sql`insert into app_settings (key, value) values (${key}, ${JSON.stringify(value)})
                   on conflict (org_id, key) do update set value = excluded.value`);
  db.kept.delete(KEPT);
}
