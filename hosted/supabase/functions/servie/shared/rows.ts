// Lists that Postgres writes as JSON itself, so that a long one costs the function no processor time:
// the text goes from the database to the caller unread.
import type { Db } from "./db.ts";
import { ident, sql, type Sql } from "./sql.ts";

/** A moment as the API writes it, in SQL: what utcIso() makes of the column. */
export const isoSql = (moment: Sql): Sql => sql`(to_char(${moment} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
  || case when date_trunc('second', ${moment}) = ${moment} then '' else to_char(${moment}, '.US') end || '+00:00')`;

/** The person in the row `alias` of users, as usersOut() has them; null where a left join found none. */
export function personSql(alias: string): Sql {
  const u = ident(alias);
  return sql`case when ${u}.id is not null then json_build_object('id', ${u}.id, 'email', ${u}.email, 'full_name', ${u}.full_name,
    'role', ${u}.role, 'title', ${u}.title, 'status', ${u}.status, 'job_title_id', ${u}.job_title_id,
    'job_title', (select j.name from job_titles j where j.id = ${u}.job_title_id), 'profile_id', ${u}.profile_id,
    'positions', '[]'::json, 'access', null, 'has_overrides', false) end`;
}

/** ok(data), where `query` gives data as one JSON value. */
export async function sendJson(db: Db, query: Sql): Promise<Response> {
  const data = await db.value<string>(sql`select (${query})::text`);
  return new Response(`{"success":true,"data":${data},"error":null}`, { headers: { "content-type": "application/json" } });
}

/** ok([...]), where each row of `query` is one JSON value, in its order. */
export const sendRows = (db: Db, query: Sql): Promise<Response> =>
  sendJson(db, sql`select coalesce(json_agg(r.item), '[]') from (${query}) r(item)`);
