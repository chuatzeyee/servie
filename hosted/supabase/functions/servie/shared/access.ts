// Who may do what (backend/app/access.py): a person's profile, then their own exceptions, then the
// modules switched off for everyone.
import type { Module } from "../contract/types.ts";
import values from "../contract/values.json" with { type: "json" };
import { BRAND } from "./brand.ts";
import type { Db } from "./db.ts";
import { refuse } from "./errors.ts";
import { oneAtATime } from "./lists.ts";
import type { User } from "./people.ts";
import { settings } from "./settings.ts";
import { sql, type Sql } from "./sql.ts";

export const LEVELS = ["hidden", "view", "edit", "manage"] as const;
export const SCOPES = ["own", "roles", "teams", "everyone"] as const;
export type Level = typeof LEVELS[number];
export type Scope = typeof SCOPES[number];
export type Grant = { level: Level; scope: Scope | null };
export type Grants = Record<Module, Grant>;

export const MODULES = values.modules as Module[];
export const SCOPED = new Set<string>(values.scoped);
export const ALWAYS_ON = new Set<string>(values.always_on);
export const SWITCHED_OFF = `This part of ${BRAND} is switched off.`;
const SEEDED = values.seed_profiles as unknown as Record<string, Grants>;
const ROLE_PROFILE = values.role_profile as Record<User["role"], string>;

type Person = Pick<User, "id" | "role" | "profile_id">;
type Exception = { user_id: number; module: Module; level: Level | null; scope: Scope | null };

export const atLeast = (grant: Grant | undefined, level: Level) =>
  grant !== undefined && LEVELS.indexOf(grant.level) >= LEVELS.indexOf(level);

const empty = (): Grants => Object.fromEntries(MODULES.map((m) => [m, { level: "hidden", scope: SCOPED.has(m) ? "everyone" : null }])) as Grants;

/** The grants of these people by id, whether a module is switched on or not: three queries for any number. */
export async function ownGrants(db: Db, people: readonly Person[]): Promise<Map<number, Grants>> {
  const profiles = new Map<number, Grants>(
    (await db.values<number>(sql`select id from access_profiles`)).map((id) => [id, empty()]));
  const rows = await db.all<Grant & { profile_id: number; module: Module }>(
    sql`select profile_id, module, level, scope from profile_grants where profile_id = any(${people.map((p) => p.profile_id)}::int[])`);
  for (const { profile_id, module, level, scope } of rows) {
    if (MODULES.includes(module)) profiles.get(profile_id)![module] = { level, scope };
  }
  const exceptions = await db.all<Exception>(
    sql`select user_id, module, level, scope from user_overrides where user_id = any(${people.map((p) => p.id)}::int[])`);
  return new Map(people.map((person) => {
    // no profile, or one that is gone: the one that belongs to the role
    const base = profiles.get(person.profile_id ?? -1) ?? SEEDED[ROLE_PROFILE[person.role]];
    const mine = exceptions.filter((e) => e.user_id === person.id && MODULES.includes(e.module));
    const changed = mine.map((e) => [e.module, { level: e.level ?? base[e.module].level, scope: e.scope ?? base[e.module].scope }]);
    return [person.id, { ...base, ...Object.fromEntries(changed) }];
  }));
}

/** The same with the modules that are switched off hidden: what counts. */
export async function effectiveAccess(db: Db, people: readonly Person[]): Promise<Map<number, Grants>> {
  const off = (await settings(db)).modules_off as Module[];
  const own = await ownGrants(db, people);
  return new Map([...own].map(([id, grants]) =>
    [id, { ...grants, ...Object.fromEntries(off.map((m) => [m, { level: "hidden", scope: grants[m].scope }])) }]));
}

export const accessOf = async (db: Db, person: Person): Promise<Grants> => (await effectiveAccess(db, [person])).get(person.id)!;

export const has = async (db: Db, person: Person, module: Module, level: Level) => atLeast((await accessOf(db, person))[module], level);

/** For the paths that no signed-in person's access covers, and those that use another module's data. */
export async function requireModuleOn(db: Db, module: Module): Promise<void> {
  if (((await settings(db)).modules_off as string[]).includes(module)) refuse(403, SWITCHED_OFF);
}

/** Lets one request at a time change who may do what in this organisation, until its transaction ends.
 * Call it before the first change and before reading what the change is based on. */
export const lockAccess = (db: Db) => oneAtATime(db, "access");

/** After any change that may affect who manages Admin: 409, and with it the change is undone, when
 * nobody would be left or `actor` would lose their own. Of two requests at the same moment the second
 * waits here for the first, and then sees what it changed. */
export async function assertAdminRemains(db: Db, actor: Person): Promise<void> {
  await lockAccess(db);
  const active = await db.all<User>(sql`select * from users where status = 'active'`);
  const access = await effectiveAccess(db, active);
  const manages = (id: number) => atLeast(access.get(id)?.admin, "manage");
  if (!active.some((person) => manages(person.id))) refuse(409, "This would leave nobody able to manage Admin.");
  if (!manages(actor.id)) refuse(409, "You can't remove your own Admin access.");
}

const ROLES_OF = (id: number) =>
  sql`select id from org_roles where lead_id = ${id} union select role_id from org_role_members where user_id = ${id}`;
const SEATS_IN = (roles: Sql) =>
  sql`select lead_id from org_roles where id in (${roles}) union select user_id from org_role_members where role_id in (${roles})`;

/** The ids of the people whose data `viewer` may see in `module`; null means everyone. A scoped module
 * without a scope counts as "own". */
export async function visibleUserIds(db: Db, viewer: Person, module: Module, grants?: Grants): Promise<number[] | null> {
  const { scope } = (grants ?? await accessOf(db, viewer))[module];
  if (!SCOPED.has(module) || scope === "everyone") return null;
  if (scope !== "roles" && scope !== "teams") return [viewer.id];
  const mine = ROLES_OF(viewer.id);
  const teams = sql`select id from teams where leader_id = ${viewer.id} union select team_id from org_roles where id in (${mine})`;
  const seats = scope === "roles"
    ? SEATS_IN(mine)
    : sql`${SEATS_IN(sql`select id from org_roles where team_id in (${teams})`)} union select leader_id from teams where id in (${teams})`;
  const found = await db.values<number | null>(seats);
  return [...new Set([viewer.id, ...found.filter((id) => id !== null)])];
}

/** The condition on `tasks t` for somebody who sees the tasks of `ids`: owned by one of them or shared with one. */
export const taskVisible = (ids: readonly number[] | null): Sql => ids === null ? sql`true` : sql`(t.owner_id = any(${[...ids]}::int[])
  or exists (select 1 from task_collaborators c where c.task_id = t.id and c.user_id = any(${[...ids]}::int[])))`;

/** Whether `viewer` could open the task. */
export async function seesTask(db: Db, viewer: Person, taskId: number): Promise<boolean> {
  const grants = await accessOf(db, viewer);
  if (!atLeast(grants.tasks, "view")) return false;
  const ids = await visibleUserIds(db, viewer, "tasks", grants);
  return await db.value(sql`select 1 from tasks t where t.id = ${taskId} and ${taskVisible(ids)}`) !== undefined;
}
