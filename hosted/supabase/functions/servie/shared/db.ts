// The database, one transaction for each request.
//
// The function reaches Postgres through Supabase's pooler in transaction mode: a server connection is
// ours from BEGIN to COMMIT and somebody else's after. So nothing is prepared by name, nothing is set
// for a session (only `set_config(..., true)`), and no query is sent outside a transaction. The driver
// is pg and not postgres.js, which sends queries ahead of the answers and cannot be told not to.
import pg from "pg";
import { connections, databaseUrl } from "./env.ts";
import { ident, join, sql, Sql } from "./sql.ts";

const TIMESTAMPTZ = 1184, DATE = 1082, INT8 = 20, NUMERIC = 1700;
const asText = (value: string) => value;
/** Dates and times stay the text that Postgres writes: a Date would lose the microseconds (time.ts). */
const PARSERS: Record<number, (value: string) => unknown> = {
  [TIMESTAMPTZ]: asText, [DATE]: asText, [INT8]: Number, [NUMERIC]: Number,
};
const types = {
  // deno-lint-ignore no-explicit-any
  getTypeParser: (oid: number, format?: any): any => (format !== "binary" && PARSERS[oid]) || pg.types.getTypeParser(oid, format),
};

const pool = new pg.Pool({ connectionString: databaseUrl, max: connections, idleTimeoutMillis: 20_000, connectionTimeoutMillis: 15_000, types });
pool.on("error", () => {});  // an idle connection that the pooler closed: the next request opens another

export type Row = Record<string, unknown>;

/** The queries of one transaction. */
export class Db {
  /** `now` is the moment of the request, which a test may set (clock.ts). */
  constructor(private readonly client: pg.PoolClient, readonly now: Date) {}

  /** What this transaction has read once and keeps: the settings (settings.ts). */
  readonly kept = new Map<string, unknown>();

  async all<T = Row>(query: Sql): Promise<T[]> {
    return (await this.client.query(query.build())).rows as T[];
  }

  async one<T = Row>(query: Sql): Promise<T | undefined> {
    return (await this.all<T>(query))[0];
  }

  /** The first column of the first row. */
  async value<T>(query: Sql): Promise<T | undefined> {
    const row = await this.one(query);
    return row && Object.values(row)[0] as T;
  }

  /** The first column of every row. */
  async values<T>(query: Sql): Promise<T[]> {
    return (await this.all(query)).map((row) => Object.values(row)[0] as T);
  }

  /** How many rows it changed. */
  async run(query: Sql): Promise<number> {
    return (await this.client.query(query.build())).rowCount ?? 0;
  }

  /** Adds a row and returns it whole. What is left out takes the column's default; org_id always does. */
  async insert<T = Row>(table: string, row: Row): Promise<T> {
    const names = Object.keys(row).filter((name) => row[name] !== undefined);
    const columns = join(names.map(ident), ", ");
    const values = join(names.map((name) => sql`${row[name]}`), ", ");
    return (await this.one<T>(sql`insert into ${ident(table)} (${columns}) values (${values}) returning *`)) as T;
  }

  /** Changes the row with this id and returns it whole, or undefined where there is none. */
  update<T = Row>(table: string, id: number, changes: Row): Promise<T | undefined> {
    const names = Object.keys(changes).filter((name) => changes[name] !== undefined);
    if (!names.length) return this.one<T>(sql`select * from ${ident(table)} where id = ${id}`);
    const set = join(names.map((name) => sql`${ident(name)} = ${changes[name]}`), ", ");
    return this.one<T>(sql`update ${ident(table)} set ${set} where id = ${id} returning *`);
  }

  /** Runs `work` so that what the database refuses in it can be caught: only `work` is undone. */
  async attempt<T>(work: () => Promise<T>): Promise<T> {
    await this.client.query("savepoint attempt");
    try {
      const done = await work();
      await this.client.query("release savepoint attempt");
      return done;
    } catch (error) {
      await this.client.query("rollback to savepoint attempt");
      throw error;
    }
  }
}

/** Runs `work` in a transaction: kept when it returns, undone when it throws. */
export async function transaction<T>(now: Date, work: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("begin");
    const done = await work(new Db(client, now));
    await client.query("commit");
    return done;
  } catch (error) {
    await client.query("rollback").catch((problem: Error) => { broken = problem; });
    throw error;
  } finally {
    client.release(broken);
  }
}
