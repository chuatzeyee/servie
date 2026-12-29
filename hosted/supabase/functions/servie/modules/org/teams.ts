// Teams, their roles and who holds them.
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import type { User } from "../../shared/people.ts";
import { sql } from "../../shared/sql.ts";
import { membersOf, requireUser, type Role, roleOf, roleOut, type Team, teamOf, teamsOut } from "./read.ts";

export const teamRoutes: Routes = {
  "POST /api/org/teams": async ({ db, user, body }) => {
    const team = await db.insert<Team>("teams", { name: body.name });
    await logAction(db, user.id, "org_create_team", "team", team.id, { before: null, after: { name: team.name } });
    return ok((await teamsOut(db, [team]))[0]);
  },

  "PATCH /api/org/teams/{team_id}": async ({ db, user, path, body }) => {
    const { id, name, leader_id } = await teamOf(db, path.team_id);
    await requireUser(db, body.leader_id);
    const team = (await db.update<Team>("teams", id, body))!;
    await logAction(db, user.id, "org_update_team", "team", id, { before: { name, leader_id }, after: body });
    return ok((await teamsOut(db, [team]))[0]);
  },

  "DELETE /api/org/teams/{team_id}": async ({ db, user, path }) => {
    const { id, name, leader_id } = await teamOf(db, path.team_id);
    if (await db.value(sql`select 1 from org_roles where team_id = ${id} limit 1`) !== undefined) refuse(409, "Remove this team's roles first");
    await db.run(sql`delete from teams where id = ${id}`);
    await logAction(db, user.id, "org_delete_team", "team", id, { before: { name, leader_id }, after: null });
    return ok();
  },
};

const held = ({ team_id, name, lead_id }: Role) => ({ team_id, name, lead_id });

export const roleRoutes: Routes = {
  "POST /api/org/roles": async ({ db, user, body }) => {
    await teamOf(db, body.team_id);
    await requireUser(db, body.lead_id);
    const role = await db.insert<Role>("org_roles", { team_id: body.team_id, name: body.name, lead_id: body.lead_id });
    await logAction(db, user.id, "org_create_role", "role", role.id, { before: null, after: held(role) });
    return ok(await roleOut(db, role.id));
  },

  "PATCH /api/org/roles/{role_id}": async ({ db, user, path, body }) => {
    const role = await roleOf(db, path.role_id);
    if (body.team_id !== undefined) await teamOf(db, body.team_id);
    await requireUser(db, body.lead_id);
    await db.update("org_roles", role.id, body);
    await logAction(db, user.id, "org_update_role", "role", role.id, { before: held(role), after: body });
    return ok(await roleOut(db, role.id));
  },

  "DELETE /api/org/roles/{role_id}": async ({ db, user, path }) => {
    const role = await roleOf(db, path.role_id);
    await db.run(sql`delete from org_roles where id = ${role.id}`);  // its members' seats go with it
    await logAction(db, user.id, "org_delete_role", "role", role.id, { before: held(role), after: null });
    return ok();
  },

  "PUT /api/org/roles/{role_id}/members": async ({ db, user, path, body }) => {
    const role = await roleOf(db, path.role_id);
    const wanted = [...new Set(body.user_ids)];
    const found = await db.all<Pick<User, "id" | "status">>(sql`select id, status from users where id = any(${wanted.map(String)}::bigint[])`);
    const missing = wanted.filter((id) => !found.some((person) => person.id === id)).sort((a, b) => a - b);
    if (missing.length) refuse(400, `Unknown user id(s): ${missing.join(", ")}`);
    if (found.some((person) => person.status !== "active")) refuse(400, "Only active users can be role members");
    // of two requests at once the second waits here, and replaces what the first one saved
    await db.run(sql`select 1 from org_roles where id = ${role.id} for update`);
    const before = await membersOf(db, role.id);
    await db.run(sql`delete from org_role_members where role_id = ${role.id}`);
    await db.run(sql`insert into org_role_members (role_id, user_id) select ${role.id}::int, unnest(${wanted}::int[])`);
    const after = await membersOf(db, role.id);
    await logAction(db, user.id, "org_set_role_members", "role", role.id, { before, after });
    return ok(await roleOut(db, role.id));
  },
};
