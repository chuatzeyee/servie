// People as the API writes them (schemas.UserOut), and the seats they hold (backend/app/org.py).
import type { Db } from "./db.ts";
import { sql } from "./sql.ts";

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: "admin" | "manager" | "engineer" | "assistant";
  title: string;
  status: "pending" | "active" | "disabled";
  created_at: string;
  job_title_id: number | null;
  profile_id: number | null;
}

export interface Position {
  kind: "leader" | "lead" | "member";
  team_id: number;
  team: string;
  role_id: number | null;
  role: string | null;
}

export type UserOut = Omit<User, "created_at"> & {
  job_title: string | null;
  positions: Position[];
  access: unknown;
  has_overrides: boolean;
};

/** The people with these ids, by id, as a task or a notification shows them. `positions` and the rest
 * stay empty there; GET /api/users fills them (modules/users). */
export async function usersOut(db: Db, ids: readonly (number | null)[]): Promise<Map<number, UserOut>> {
  const wanted = [...new Set(ids)].filter((id) => id !== null);
  if (!wanted.length) return new Map();
  const rows = await db.all<Omit<UserOut, "positions" | "access" | "has_overrides">>(
    sql`select u.id, u.email, u.full_name, u.role, u.title, u.status, u.job_title_id, j.name as job_title, u.profile_id
        from users u left join job_titles j on j.id = u.job_title_id where u.id = any(${wanted}::int[])`);
  return new Map(rows.map((row) => [row.id, { ...row, positions: [], access: null, has_overrides: false }]));
}

/** Every seat of these people: team leader, then role lead, then role member. */
export async function positionsOf(db: Db, ids: readonly number[]): Promise<Map<number, Position[]>> {
  const rows = await db.all<Position & { user_id: number }>(
    sql`select user_id, kind, team_id, team, role_id, role from (
          select 1 as place, t.id as at, t.leader_id as user_id, 'leader' as kind, t.id as team_id, t.name as team, null::int as role_id, null as role
          from teams t
          union all
          select 2, r.id, r.lead_id, 'lead', r.team_id, t.name, r.id, r.name from org_roles r join teams t on t.id = r.team_id
          union all
          select 3, r.id, m.user_id, 'member', r.team_id, t.name, r.id, r.name
          from org_role_members m join org_roles r on r.id = m.role_id join teams t on t.id = r.team_id
        ) seats where user_id = any(${[...ids]}::int[]) order by place, at`);
  const found = new Map<number, Position[]>(ids.map((id) => [id, []]));
  for (const { user_id, ...position } of rows) found.get(user_id)!.push(position);
  return found;
}
