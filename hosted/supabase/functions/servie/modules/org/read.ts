// Teams and roles with who sits in them.
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";

export type Title = { id: number; name: string; sort: number };
export type Team = { id: number; name: string; leader_id: number | null };
export type Role = { id: number; team_id: number; name: string; lead_id: number | null };
type RoleOut = Role & { member_ids: number[] };

export async function titleOf(db: Db, id: number): Promise<Title> {
  return await db.one<Title>(sql`select id, name, sort from job_titles where id = ${id}`) ?? refuse(404, "Job title not found");
}

export async function teamOf(db: Db, id: number | null): Promise<Team> {
  return await db.one<Team>(sql`select id, name, leader_id from teams where id = ${id}`) ?? refuse(404, "Team not found");
}

export async function roleOf(db: Db, id: number): Promise<Role> {
  return await db.one<Role>(sql`select id, team_id, name, lead_id from org_roles where id = ${id}`) ?? refuse(404, "Role not found");
}

export const membersOf = (db: Db, roleId: number) =>
  db.values<number>(sql`select user_id from org_role_members where role_id = ${roleId} order by user_id`);

export const roleOut = async (db: Db, id: number): Promise<RoleOut> => ({ ...await roleOf(db, id), member_ids: await membersOf(db, id) });

export async function teamsOut(db: Db, teams: readonly Team[]) {
  const roles = await db.all<RoleOut>(sql`
    select r.id, r.team_id, r.name, r.lead_id, array(select m.user_id from org_role_members m where m.role_id = r.id order by 1) as member_ids
    from org_roles r where r.team_id = any(${teams.map((team) => team.id)}::int[]) order by r.id`);
  return teams.map(({ id, name, leader_id }) => ({
    id, name, leader_id, roles: roles.filter((role) => role.team_id === id).map(({ team_id: _team, ...role }) => role),
  }));
}

export async function requireUser(db: Db, id: number | null | undefined): Promise<void> {
  if (typeof id === "number" && await db.value(sql`select 1 from users where id = ${id}`) === undefined) refuse(400, "Unknown user");
}
