// Figures that were computed once, kept in the database until a ticket of the organisation changes
// (backend/app/ticket_cache.py; how a write makes them stale: migration 0041).
import { Buffer } from "node:buffer";
import { clock } from "./clock.ts";
import type { Db } from "./db.ts";
import { sql } from "./sql.ts";

const MAX_ENTRIES = 40;  // for each organisation, about 20 KB each
const LOCK = 7_041;  // any number that no other advisory lock of Servie has

/** `compute()`, or what it gave before for the same key on the same day and the same tickets. The key
 * must hold everything else that the result depends on. */
export async function cached<T>(db: Db, key: readonly unknown[], compute: () => Promise<T>): Promise<T> {
  const { today, zone, fyStartMonth } = await clock(db);
  const name = await digest(JSON.stringify([today, zone, fyStartMonth, ...key]));
  // the version before the figures: a write that lands in between then makes them stale, not current
  const found = await db.one<{ version: number; answer: T | null }>(sql`
    select v.version, (select a.answer from ticket_answers a where a.key = ${name} and a.version = v.version) as answer
    from (select coalesce((select version from ticket_versions), 0) as version) v`);
  if (found!.answer !== null) return found!.answer;
  const answer = await compute();
  await keep(db, name, found!.version, answer);
  return answer;
}

async function keep(db: Db, name: string, version: number, answer: unknown): Promise<void> {
  // One at a time in an organisation. Who would have to wait keeps nothing: a reader must never wait
  // for another one, nor lose its answer to a deadlock.
  const mine = await db.value<boolean>(sql`select pg_try_advisory_xact_lock(${LOCK}, hashtext(current_org()::text))`);
  if (!mine) return;
  await db.run(sql`insert into ticket_answers (key, version, answer) values (${name}, ${version}, ${JSON.stringify(answer)})
                   on conflict (org_id, key) do update set version = excluded.version, answer = excluded.answer, made_at = clock_timestamp()`);
  await db.run(sql`delete from ticket_answers where version < ${version}
                   or key in (select key from ticket_answers order by made_at desc offset ${MAX_ENTRIES})`);
}

async function digest(text: string): Promise<string> {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("base64url");
}
