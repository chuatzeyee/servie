// Everything the organisation holds, for its administrators, in parts: a request has 2 seconds of
// processor time and 256 MB. The first answer lists the tables; then each table is asked for part by
// part, and the page puts the file together. The database writes the JSON: it is not read again here.
import { logAction } from "../../shared/audit.ts";
import type { Caller, ViewAs } from "../../shared/token.ts";
import type { Db } from "../../shared/db.ts";
import type { Member } from "../../shared/enter.ts";
import { refuse } from "../../shared/errors.ts";
import { oneAtATime } from "../../shared/lists.ts";
import { ident, join, sql, type Sql } from "../../shared/sql.ts";
import { type Exported, EXPORTED, rowsOf } from "./export_tables.ts";

const PART_BYTES = 2 * 1024 * 1024;
/** How much of the month's bytes exports may take is the database's to say (servie.check_export). */
const A_DAY = 3;
const STARTED = "org_export";

export async function startExport(db: Db, user: Member) {
  // one start at a time, so that the count cannot be raced
  await oneAtATime(db, "export");
  const today = await db.value<number>(sql`select count(*) from audit_logs where action = ${STARTED} and at > now() - interval '1 day'`);
  if (today! >= A_DAY) refuse(429, `An organisation can be exported ${A_DAY} times a day. Try again tomorrow`);
  await db.run(sql`select servie.check_export(true)`);
  await logAction(db, user.id, STARTED, "setting");
  const counts = join(Object.keys(EXPORTED).map((name) => sql`select ${name}::text as name, count(*) as rows from ${ident(name)}`), " union all ");
  return {
    format: 1,
    exported_at: new Date().toISOString(),
    organisation: await db.value(sql`select servie.organisation_record()`),
    tables: await db.all(sql`select * from (${counts}) t order by name`),
  };
}

/** The place to go on from: the key of the last row of the part before, as JSON. */
function placeAfter({ key }: Exported, after: string): Sql {
  let values: unknown = null;
  try {
    values = JSON.parse(after);
  } catch { /* refused below */ }
  const right = Array.isArray(values) && values.length === key.length && values.every((v) => typeof v === "string" || Number.isSafeInteger(v));
  if (!right) refuse(422, "after must be what the part before gave as next");
  const parts = (values as (string | number)[]).map((v) => typeof v === "number" ? sql`${v}::bigint` : sql`${v}::text`);
  return sql`(${join(key.map((name) => sql`t.${ident(name)}`), ", ")}) > (${join(parts, ", ")})`;
}

export async function exportPart(db: Db, user: Member, caller: Caller | ViewAs, table: string, after: string | null): Promise<Response> {
  if ("target" in caller) refuse(403, "An export cannot be made while viewing as somebody else");
  if (!Object.hasOwn(EXPORTED, table)) refuse(404, "There is no such table");
  const started = await db.value(sql`select 1 from audit_logs where actor_id = ${user.id} and action = ${STARTED} and at > now() - interval '1 day' limit 1`);
  if (started === undefined) refuse(409, "Start an export first");
  await db.run(sql`select servie.check_export(false)`);

  const asked = EXPORTED[table];
  const keys = join(asked.key.map((name) => sql`t.${ident(name)}`), ", ");
  const line = table === "org_logo"
    ? sql`jsonb_build_object('id', t.id, 'mime', t.mime, 'data', encode(t.data, 'base64'))`
    : sql`to_jsonb(t) - ${["org_id", ...(asked.without ?? [])]}::text[]`;
  // the part ends before the row that would make it too large, but always has one
  const part = (await db.one<{ rows: string; next: string | null }>(sql`
    with lines as materialized (
      select row_number() over (order by ${keys}) as at, jsonb_build_array(${keys})::text as place, (${line})::text as line
      from ${ident(table)} t where ${after === null ? sql`true` : placeAfter(asked, after)}
      order by ${keys} limit ${rowsOf(asked) + 1}
    ), sized as (
      select *, sum(octet_length(line)) over (order by at) as size from lines
    ), taken as (
      select * from sized where at = 1 or (size <= ${PART_BYTES} and at <= ${rowsOf(asked)})
    )
    select coalesce(string_agg(line, ',' order by at), '') as rows,
           case when count(*) < (select count(*) from lines) then (array_agg(place order by at desc))[1] end as next
    from taken`))!;
  const body = `{"success":true,"data":{"table":${JSON.stringify(table)},"rows":[${part.rows}],"next":${JSON.stringify(part.next)}},"error":null}`;
  return new Response(body, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
