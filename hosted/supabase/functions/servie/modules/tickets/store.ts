// Which tickets a page is about (backend/app/ticket_store.py): the kind, the days, the filters, the search and
// "Hide alerts", as one query over the rows that count.
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { and, ident, sql, type Sql } from "../../shared/sql.ts";
import { CONTEXT_FAMILY, familyOf, hiddenTopics } from "../../shared/ticket_topics.ts";
import { addDays, daysBetween } from "../../shared/time.ts";
import { strip } from "../ticket_import/cells.ts";

/** Labels that the AI service or a person gave: no rule changes them. */
export const PRESERVED = ["ai", "manual"];
const GAP_DAYS = 7;  // more than a week without a ticket is a missing export, not a quiet week
const FILTERS = ["topic", "application", "team", "kind", "department", "state", "priority"] as const;
const SEARCHED = ["number", "caller", "description", "topic", "application"];

export interface Period {
  scope: string;
  date_from: string;
  date_to: string;
}
export type Filters = Record<typeof FILTERS[number] | "family", string>;

/** "" for no day, else a day of the calendar. */
export function parseDay(value: string, field: string): string | null {
  if (!value) return null;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) && value > "0001" ? new Date(`${value}T00:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) refuse(400, `${field} must be YYYY-MM-DD`);
  return value;
}

export function parseScope(scope: string): void {
  if (!["", "interaction", "incident"].includes(scope)) refuse(400, "scope must be interaction or incident");
}

/** `from ... where ...` for the rows `r` with their upload `b` that count: uploads overlap, so of the rows with
 * one number in one system only the last does, and one without a number always. The kind narrows what "the
 * last" is looked for in; the days do not. */
export function live({ scope, date_from, date_to }: Period, more: readonly Sql[] = []): Sql {
  const [first, last] = [parseDay(date_from, "date_from"), parseDay(date_to, "date_to")];
  parseScope(scope);
  const conditions = [
    sql`not exists (select 1 from ticket_rows later join ticket_batches lb on lb.id = later.batch_id
      where later.number = r.number and later.number <> '' and later.id > r.id and lb.system = b.system ${scope ? sql`and lb.dataset = ${scope}` : sql``})`,
    ...(scope ? [sql`b.dataset = ${scope}`] : []),
    ...(first ? [sql`r.opened >= ${`${first} 00:00+00`}::timestamptz`] : []),
    ...(last ? [sql`r.opened < ${`${addDays(last, 1)} 00:00+00`}::timestamptz`] : []),
    ...more,
  ];
  return sql`from ticket_rows r join ticket_batches b on b.id = r.batch_id where ${and(conditions)}`;
}
export const EVERY: Period = { scope: "", date_from: "", date_to: "" };

export function parseNoise(noise: string): boolean {
  if (noise !== "hide" && noise !== "show") refuse(400, "noise must be hide or show");
  return noise === "hide";
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** The rows of the list: the period narrowed by the filters, the search and "Hide alerts". */
export async function explore(db: Db, asked: Period & Filters & { q: string; noise: string }): Promise<Sql> {
  const hidden = await hiddenTopics(db);
  const more = FILTERS.filter((name) => asked[name]).map((name) => sql`r.${ident(name)} = ${asked[name]}`);
  if (asked.family) {
    const topics = await db.values<string>(sql`select distinct topic from ticket_rows`);
    more.push(sql`r.topic = any(${topics.filter((topic) => familyOf(topic, hidden) === asked.family)})`);
  }
  // the period's own faults come first
  live(asked);
  // who asks for alerts by name gets them
  if (parseNoise(asked.noise) && !hidden.includes(asked.topic) && asked.family !== CONTEXT_FAMILY) more.push(sql`r.topic <> all(${hidden})`);
  const words = strip(asked.q);
  if (words) {
    const like = `%${escapeLike(words)}%`;
    more.push(SEARCHED.map((name) => sql`r.${ident(name)} ilike ${like}`).reduce((all, one) => sql`${all} or ${one}`));
  }
  return live(asked, more);
}

const NEWEST = sql`r.opened desc nulls last, r.id`;
const SORTS: Record<string, Sql> = {
  "-opened": NEWEST,
  "opened": sql`r.opened asc nulls last, r.id`,
  "number": sql`r.number, r.id`,
  "topic": sql`r.topic, ${NEWEST}`,
  "-resolution": sql`servie.resolution_hours(r.opened, coalesce(r.resolved_at, r.closed_at)) desc nulls last, ${NEWEST}`,
};
export const orderBy = (sort: string): Sql =>
  Object.hasOwn(SORTS, sort) ? SORTS[sort] : refuse(400, "sort must be -opened, opened, number, topic or -resolution");

// ---------- coverage ----------

/** The days, in order, on which a ticket of this kind was opened. */
export const openedDays = (db: Db, dataset: string): Promise<string[]> =>
  db.values<string>(sql`select distinct (r.opened at time zone 'UTC')::date as day ${live({ ...EVERY, scope: dataset }, [sql`r.opened is not null`])} order by day`);

/** Empty runs between days that are more than a week apart. */
export const findGaps = (days: readonly string[]): [string, string][] =>
  days.flatMap((day, i): [string, string][] => i && daysBetween(days[i - 1], day) > GAP_DAYS ? [[addDays(days[i - 1], 1), addDays(day, -1)]] : []);
