// The lists that Admin edits and other records point at: networks, sites and task categories. What the
// modules that use one need (backend/app/routes/reference.py, the part "what every list shares").
import type { Db } from "./db.ts";
import { refuse } from "./errors.ts";
import { ident, sql } from "./sql.ts";

/** Each list, with the column that other records hold. */
const HELD = {
  network: ["networks", "key"],
  site: ["sites", "name"],
  category: ["task_categories", "key"],
} as const;
export type Listed = keyof typeof HELD;

/** Whether a row of the list has `value`. Call it after writing what holds the value: a delete or a
 * rename of the row has then either finished, or waits and finds that use. */
export async function isListed(db: Db, thing: Listed, value: string): Promise<boolean> {
  const [table, column] = HELD[thing];
  return await db.value(sql`select 1 from ${ident(table)} where ${ident(column)} = ${value} for share`) !== undefined;
}

/** 422 when no row of the list has `value`. Call it when isListed may be. */
export async function checkListed(db: Db, thing: Listed, value: string): Promise<void> {
  if (!await isListed(db, thing, value)) refuse(422, `Unknown ${thing}`);
}

/** The row, read only once no other request can change it or start to refer to it. */
export async function getLocked<T>(db: Db, table: string, id: number | string, thing: string): Promise<T> {
  const column = ident(typeof id === "string" ? "key" : "id");
  return await db.one<T>(sql`select * from ${ident(table)} where ${column} = ${id} for update`) ?? refuse(404, `${thing} not found`);
}

/** 409 "Used by 3 assets and 1 template", from how many of each thing hold the row. Count after the
 * DELETE, which this undoes: a request that starts to use the row is then counted, or finds it gone. */
export function refuseIfUsed(counts: Record<string, number>): void {
  const used = Object.entries(counts).filter(([, n]) => n).map(([thing, n]) => `${n} ${thing}${n === 1 ? "" : "s"}`);
  if (used.length) refuse(409, `Used by ${[used.slice(0, -1).join(", "), used.at(-1)].filter(Boolean).join(" and ")}`);
}

/** Lets one request of the organisation at a time past this point, until its transaction ends: for a
 * rule over several rows that no unique key holds. */
export async function oneAtATime(db: Db, what: string): Promise<void> {
  await db.run(sql`select pg_advisory_xact_lock(hashtextextended(${`servie ${what} `} || current_org()::text, 0))`);
}
