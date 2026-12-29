// Which sample rows a removal would leave, and why: one stays while a row of somebody's own points at
// it, and so does whatever a staying row itself needs (backend/app/sample_data.py).
import type { Db } from "../../shared/db.ts";
import { ident, join, sql, type Sql } from "../../shared/sql.ts";
import { keyOf, POINTERS, type Pointer, type Ref, TABLES, thing } from "./kinds.ts";

type Row = Record<string, unknown>;
interface Found {
  ref: Ref;
  row: Row;
}
/** The sample rows that are still there, by nameOf(ref). */
export type Rows = Map<string, Found>;
interface Use {
  /** The sample row that points; null for rows of the organisation's own, `count` of them. */
  by: string | null;
  table: string;
  of: string;
  part: boolean;
  count: number;
}

const nameOf = ([table, key]: Ref) => `${table}/${key}`;

/** Locked, no other request can start to use one meanwhile. */
export async function sampleRows(db: Db, lock = false): Promise<Rows> {
  const noted = await db.all<{ table_name: string; keys: string[] }>(
    sql`select table_name, array_agg(row_key) as keys from sample_rows group by table_name`);
  const rows: Rows = new Map();
  for (const table of TABLES) {
    const keys = noted.find((note) => note.table_name === table)?.keys;
    if (!keys) continue;
    const key = keyOf(table);
    const type = key === "id" ? sql`int[]` : sql`text[]`;
    for (const row of await db.values<Row>(sql`select to_jsonb(t) from ${ident(table)} t where t.${ident(key)} = any(${keys}::${type})
                                              order by t.${ident(key)} ${lock ? sql`for update` : sql``}`)) {
      const ref: Ref = [table, String(row[key])];
      rows.set(nameOf(ref), { ref, row });
    }
  }
  return rows;
}

function usesBy(pointer: Pointer, rows: Rows, at: number): Sql | null {
  const held = [...rows.values()].filter(({ ref }) => ref[0] === pointer.to).map(({ row }) => row[pointer.by ?? keyOf(pointer.to)]);
  if (!held.length) return null;
  const own = [...rows.values()].filter(({ ref }) => ref[0] === pointer.from).map(({ ref }) => ref[1]);
  const column = ident(pointer.column);
  const values = typeof held[0] === "number" ? sql`${held}::int[]` : sql`${held}::text[]`;
  // the sample's own rows one by one, any others counted
  const by = TABLES.includes(pointer.from)
    ? sql`case when x.${ident(keyOf(pointer.from))}::text = any(${own}::text[]) then x.${ident(keyOf(pointer.from))}::text end`
    : sql`null::text`;
  return sql`select ${at}::int as at, ${by} as by, x.${column}::text as value, count(*) as count
             from ${ident(pointer.from)} x where x.${column} = any(${values}) group by 2, 3`;
}

async function usesOf(db: Db, rows: Rows): Promise<Use[]> {
  const parts = POINTERS.map((pointer, at) => usesBy(pointer, rows, at)).filter((part) => part !== null);
  if (!parts.length) return [];
  const found = await db.all<{ at: number; by: string | null; value: string; count: number }>(join(parts, " union all "));
  return found.map(({ at, by, value, count }) => {
    const { from, to, by: column = keyOf(to), part = false } = POINTERS[at];
    const target = [...rows.values()].find(({ ref, row }) => ref[0] === to && String(row[column]) === value)!;
    return { by: by === null ? null : nameOf([from, by]), table: from, of: nameOf(target.ref), part, count };
  });
}

const counted = (uses: readonly Use[]): string => {
  const things = uses.reduce((all, { table, count }) => all.set(thing(table), (all.get(thing(table)) ?? 0) + count), new Map<string, number>());
  return [...things].sort(([a], [b]) => a < b ? -1 : 1).map(([name, n]) => `${n} ${name}${n === 1 ? "" : "s"}`).join(", ");
};

/** The staying rows with the reason; a part that stays with its row has none. */
export async function staying(db: Db, rows: Rows): Promise<Map<string, string>> {
  const uses = await usesOf(db, rows);
  const taken = [...rows.values()].filter(({ ref, row }) => ref[0] === "tasks" && !rows.has(nameOf(["users", String(row.owner_id)])));
  const names = new Map((await db.all<{ id: number; full_name: string }>(
    sql`select id, full_name from users where id = any(${taken.map(({ row }) => row.owner_id)}::int[])`)).map((u) => [u.id, u.full_name]));
  const owners = new Map(taken.map(({ ref, row }) => [nameOf(ref), names.get(row.owner_id as number)!]));

  const stays = new Set(owners.keys());
  for (let before = -1; before < stays.size;) {
    before = stays.size;
    for (const { by, of, part } of uses) {
      if (by === null || stays.has(by)) stays.add(of);
      else if (part && stays.has(of)) stays.add(by);
    }
  }
  return new Map([...stays].map((name) => {
    const reasons = counted(uses.filter(({ by, of, part }) => of === name && (by === null || (stays.has(by) && !part))));
    return [name, [owners.has(name) ? `Now ${owners.get(name)}'s` : "", reasons && `Used by ${reasons}`].filter(Boolean).join(". ")];
  }));
}

const NAMES = ["full_name", "title", "name", "label", "inventory_number", "filename", "summary"];

/** For the page: by table, then by key. */
export function shown(rows: Rows, stays: ReadonlyMap<string, string>) {
  const before = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return [...stays].filter(([, why]) => why).map(([name, why]) => ({ why, ...rows.get(name)! }))
    .sort((a, b) => before(a.ref[0], b.ref[0]) || before(a.ref[1], b.ref[1]))
    .map(({ why, ref, row }) => ({ name: row[NAMES.find((column) => column in row) ?? ""] ?? "", kind: thing(ref[0]), why }));
}
