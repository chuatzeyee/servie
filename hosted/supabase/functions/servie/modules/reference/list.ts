// One list that Admin edits: what making, changing and deleting a row of any of them share.
import type { Db } from "../../shared/db.ts";
import { logAction } from "../../shared/audit.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { getLocked, oneAtATime, refuseIfUsed } from "../../shared/lists.ts";
import { ident, join, sql, type Sql } from "../../shared/sql.ts";
import { newKey, refuseUsedName } from "./names.ts";

export type Entry = { key: string; name: string; sort: number };
type Changes = Record<string, unknown> & { name?: string | null; sort?: number | null };

export interface List {
  table: string;
  /** "network": in the history, and the key of a name without a letter. */
  thing: string;
  /** Its fields as the API names them, in order, and the columns they are in. */
  fields: Record<string, string>;
  /** How many of each thing hold this row. */
  uses(row: Entry): Record<string, Sql>;
  /** What else a new name changes. */
  renamed?(db: Db, from: string, to: string): Promise<void>;
}

const titled = (list: List) => list.thing[0].toUpperCase() + list.thing.slice(1);

export function rowsOf(db: Db, list: List): Promise<Entry[]> {
  const columns = join(Object.entries(list.fields).map(([field, column]) => sql`${ident(column)} as ${ident(field)}`), ", ");
  return db.all<Entry>(sql`select ${columns} from ${ident(list.table)} order by sort, key`);
}

const write = (db: Db, list: List, actor: number, change: "create" | "update" | "delete", before: Entry | null, after: Entry | null) =>
  logAction(db, actor, `org_${change}_${list.thing}`, list.thing, null, { before, after });

/** Two names that differ in capitals only are one name, and the order is one for the whole list: the
 * database has no key for either, so changes to a list go one after the other. */
const inTurn = (db: Db, list: List) => oneAtATime(db, list.table);

export async function create(db: Db, list: List, actor: number, body: { name: string }) {
  await inTurn(db, list);
  const rows = await rowsOf(db, list);
  refuseUsedName(body.name, rows.map((row) => row.name));
  const values: Record<string, unknown> = {
    ...body, key: newKey(body.name, rows.map((row) => row.key), list.thing), sort: rows.length ? rows.at(-1)!.sort + 1 : 0,
  };
  await db.insert(list.table, Object.fromEntries(Object.entries(list.fields).map(([field, column]) => [column, values[field]])));
  const after = Object.fromEntries(Object.keys(list.fields).map((field) => [field, values[field]])) as Entry;
  await write(db, list, actor, "create", null, after);
  return ok(after);
}

/** Puts the row at `place` (past the end: last) and numbers the whole list again. */
async function move(db: Db, list: List, rows: readonly Entry[], key: string, place: number): Promise<void> {
  const others = rows.map((row) => row.key).filter((other) => other !== key);
  const keys = [...others.slice(0, place), key, ...others.slice(place)];
  await db.run(sql`update ${ident(list.table)} l set sort = n.at - 1
                   from unnest(${keys}::text[]) with ordinality n(key, at) where l.key = n.key and l.sort <> n.at - 1`);
}

export async function update(db: Db, list: List, actor: number, key: string, changes: Changes) {
  await inTurn(db, list);
  await getLocked(db, list.table, key, titled(list));
  const empty = Object.keys(changes).find((field) => changes[field] === null);
  if (empty) refuse(422, `${empty} cannot be null`);
  const rows = await rowsOf(db, list);
  const before = rows.find((row) => row.key === key)!;
  const { sort, ...values } = changes;
  if (values.name) refuseUsedName(values.name, rows.filter((row) => row !== before).map((row) => row.name));
  const sets = Object.entries(values).map(([field, value]) => sql`${ident(list.fields[field])} = ${value}`);
  if (sets.length) await db.run(sql`update ${ident(list.table)} set ${join(sets, ", ")} where key = ${key}`);
  if (typeof sort === "number") await move(db, list, rows, key, sort);
  const after = (await rowsOf(db, list)).find((row) => row.key === key)!;
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    if (after.name !== before.name) await list.renamed?.(db, before.name, after.name);
    await write(db, list, actor, "update", before, after);
  }
  return ok(after);
}

export async function remove(db: Db, list: List, actor: number, key: string) {
  await getLocked(db, list.table, key, titled(list));
  const before = (await rowsOf(db, list)).find((row) => row.key === key)!;
  await db.run(sql`delete from ${ident(list.table)} where key = ${key}`);
  const counts: Record<string, number> = {};
  for (const [thing, count] of Object.entries(list.uses(before))) counts[thing] = (await db.value<number>(count))!;
  refuseIfUsed(counts);
  await write(db, list, actor, "delete", before, null);
  return ok();
}
