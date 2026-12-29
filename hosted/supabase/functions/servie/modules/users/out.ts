// People as Admin and their own page show them.
import type { Grants } from "../../shared/access.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { positionsOf, type User, type UserOut, usersOut } from "../../shared/people.ts";
import { pageWords, ticketSystem } from "../../shared/profile.ts";
import { sql } from "../../shared/sql.ts";

export async function personOf(db: Db, id: number): Promise<User> {
  return await db.one<User>(sql`select * from users where id = ${id}`) ?? refuse(404, "User not found");
}

/** In full, as GET /api/users and GET /api/users/me give them. */
export async function fullUsersOut(db: Db, ids: readonly number[]): Promise<UserOut[]> {
  const [people, positions] = [await usersOut(db, ids), await positionsOf(db, ids)];
  const changed = new Set(await db.values<number>(sql`select distinct user_id from user_overrides where user_id = any(${[...ids]}::int[])`));
  return ids.map((id) => ({ ...people.get(id)!, positions: positions.get(id)!, has_overrides: changed.has(id) }));
}

/** What a signed-in page starts with: the person, what they may do and the organisation's words. */
export async function ownPage(db: Db, id: number, access: Grants) {
  const [person] = await fullUsersOut(db, [id]);
  return { ...person, ticket_system: await ticketSystem(db), access, words: await pageWords(db) };
}
