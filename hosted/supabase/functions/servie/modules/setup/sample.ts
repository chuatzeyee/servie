// Puts the sample rows into the tables, many at a time, and keeps their numbers.
import type { Db } from "../../shared/db.ts";
import { ident, join, sql } from "../../shared/sql.ts";
import { addDays } from "../../shared/time.ts";
import type { Ref } from "./kinds.ts";

type Row = Record<string, unknown>;

export class Sample {
  /** To be written down, so that a removal finds them. What the database deletes with them is not here. */
  readonly noted: Ref[] = [];

  constructor(readonly db: Db, readonly on: ReadonlySet<string>, readonly today: string) {}

  day(offset: number): string {
    return addDays(this.today, offset);
  }

  ago(days: number): string {
    return new Date(this.db.now.getTime() - days * 86_400_000).toISOString();
  }

  /** Every row names the same columns; the others take their defaults. Returns the keys, in order. */
  async add(table: string, rows: readonly Row[], key = "id"): Promise<(number | string)[]> {
    if (!rows.length) return [];
    const columns = join(Object.keys(rows[0]).map(ident), ", ");
    return await this.db.values(sql`
      insert into ${ident(table)} (${columns}) select ${columns} from jsonb_populate_recordset(null::${ident(table)}, ${JSON.stringify(rows)}::jsonb)
      returning ${ident(key)}`);
  }

  async put(table: string, rows: readonly Row[]): Promise<number[]> {
    const ids = await this.add(table, rows) as number[];
    this.noted.push(...ids.map((id): Ref => [table, String(id)]));
    return ids;
  }

  /** For the two tables whose keys are made from names. */
  async putNamed(table: "sites" | "networks", row: Row & { key: string }): Promise<void> {
    await this.add(table, [row], "key");
    this.noted.push([table, row.key]);
  }

  async countRows(batches: readonly number[]): Promise<void> {
    await this.db.run(sql`update ticket_batches b set row_count = (select count(*) from ticket_rows r where r.batch_id = b.id)
                          where b.id = any(${[...batches]}::int[])`);
  }
}
