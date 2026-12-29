// The end of an import: its parts become tickets in one transaction, and the answer is the receipt that
// backend/app/routes/tickets.py gives (_receipt, _save_tickets, _save_survey).
import { logAction } from "../../shared/audit.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { ident, join, sql, type Sql } from "../../shared/sql.ts";
import { hiddenTopics } from "../../shared/ticket_topics.ts";
import { dayOf, utcIso } from "../../shared/time.ts";
import { DATE_FIELDS, remember } from "./match.ts";
import type { Plan } from "./plan.ts";
import { STORED } from "./prepare.ts";

const MONTH_FILE = /^servicenow-(incident|interaction|survey)-month-(\d{4}-\d{2})\.xlsx$/;
export const FULL = "Servie has no room for more tickets at the moment. Try again later.";

export const tooMany = (left: number, count: number): never =>
  refuse(409, `Your organisation can keep ${Math.max(left, 0).toLocaleString("en-US")} more tickets, and this file has ${count.toLocaleString("en-US")}. ` +
    "Delete an older upload first, or export a shorter period.");

export const roomFor = async (db: Db): Promise<{ left: number; full: boolean }> =>
  (await db.one<{ left: number; full: boolean }>(sql`select p_left as left, p_full as full from servie.ticket_room()`))!;

const PARTS_AT_ONCE = 8;
/** From so many tickets on, what the database knows of the table no longer holds. */
const MANY = 1_000;

/** Every row of the parts, or of some of them, in the file's order; `at` is its place. */
const staged = (id: string, from = 0, to = 2 ** 31 - 1): Sql => sql`
  (select e.value as v, row_number() over (order by p.part, e.place) as at
   from ticket_import_parts p cross join lateral json_array_elements(p.rows) with ordinality e(value, place) where p.import_id = ${id} and p.part >= ${from} and p.part < ${to})`;

/** Whether another import that ended since this one began holds one of its tickets. */
export const changedSince = async (db: Db, id: string, plan: Plan): Promise<boolean> =>
  await db.value(sql`
    select 1 from ticket_imports i join ticket_batches b on b.system = ${plan.system} and b.created_at > i.started_at join ticket_rows r on r.batch_id = b.id
    where i.id = ${id} and r.number <> '' and r.number in (select v ->> ${STORED.indexOf("number")}::int from ${staged(id)} s) limit 1`) !== undefined;

interface Days {
  first: string | null;
  last: string | null;
  count: number;
}

/** Records a whole-month export by its file name, but only when the content agrees with the name, so that a
 * renamed file never closes a month for good. */
async function markDone(db: Db, plan: Plan, { first, last, count }: Days): Promise<string | null> {
  const [, dataset, month] = MONTH_FILE.exec(plan.filename) ?? [];
  if (dataset !== plan.dataset || (first !== null && (first.slice(0, 7) !== month || last!.slice(0, 7) !== month))) return null;
  await db.run(sql`insert into ticket_backfills (dataset, month, rows) values (${dataset}, ${month}, ${count})
    on conflict (org_id, dataset, month) do update set rows = excluded.rows, done_at = clock_timestamp()`);
  return month;
}

export async function saveTickets(db: Db, userId: number, id: string, plan: Plan, unparsed: number): Promise<Record<string, unknown>> {
  const { dataset, system, filename } = plan;
  // a ticket is updated when its number was there in an upload of the same kind and system
  const tally = (await db.one<{ rows: number; updated: number; first: string | null; last: string | null; opened: number }>(sql`
    select count(*) as rows, min(s.opened) as first, max(s.opened) as last, count(s.opened) as opened,
      count(*) filter (where s.number <> '' and exists (
        select 1 from ticket_rows r join ticket_batches b on b.id = r.batch_id
        where r.number = s.number and b.dataset = ${dataset} and b.system = ${system})) as updated
    from (select v ->> ${STORED.indexOf("number")}::int as number, v ->> ${STORED.indexOf("opened")}::int as opened from ${staged(id)} s) s`))!;
  const batch = await db.insert<{ id: number; created_at: string }>("ticket_batches", {
    filename, dataset, system, uploaded_by_id: userId, row_count: tally.rows,
  });
  const values = STORED.map((column, i) => DATE_FIELDS.includes(column) ? sql`((v ->> ${i}::int) || '+00')::timestamptz` : sql`v ->> ${i}::int`);
  const last = (await db.value<number>(sql`select max(part) from ticket_import_parts where import_id = ${id}`))!;
  // Some parts at a time, as no statement may take long. What the search needs came with the parts.
  await db.run(sql`select set_config('servie.tickets_indexed', 'on', true)`);
  for (let from = 0, row = 0; from <= last; from += PARTS_AT_ONCE) {
    const to = from + PARTS_AT_ONCE;
    await db.run(sql`insert into ticket_rows (batch_id, ${join(STORED.map(ident), ", ")})
      select ${batch.id}, ${join(values, ", ")} from ${staged(id, from, to)} s order by s.at`);
    row = (await db.value<number>(sql`select servie.place_passages(${id}, ${from}, ${to}, ${batch.id}, ${system}, ${row})`))!;
  }
  await db.run(sql`select set_config('servie.tickets_indexed', '', true)`);
  await db.run(sql`
    insert into ticket_people (uin, words, first_word)
    select distinct on (e.value ->> 'uin') e.value ->> 'uin', (e.value ->> 'words')::smallint, (e.value ->> 'first_word')::int
    from ticket_import_parts p cross join lateral json_array_elements(p.people) e where p.import_id = ${id}
    order by e.value ->> 'uin', (e.value ->> 'words')::int desc on conflict (org_id, uin) do update set words = excluded.words, first_word = excluded.first_word
    where coalesce(ticket_people.words, 0) = 0`);
  if (tally.rows > MANY) await db.run(sql`select servie.count_tickets_anew()`);
  const unclassified = await db.value<number>(sql`select count(*) from ticket_rows r
    where r.batch_id = ${batch.id} and servie.ticket_topic_class(r.topic, ${await hiddenTopics(db)}) = 'fallback'`);
  const found = new Set(plan.sheets.flatMap((sheet) => sheet.fields));
  const days = { first: tally.first && dayOf(tally.first), last: tally.last && dayOf(tally.last), count: tally.opened };
  const month = await markDone(db, plan, days);
  await logAction(db, userId, "upload_ticket_batch", "ticket_batch", batch.id, { rows: tally.rows });
  if (plan.match) await remember(db, system, dataset, plan.match);
  return {
    id: batch.id, filename, dataset, row_count: tally.rows, created_at: utcIso(batch.created_at),
    receipt: {
      dataset, rows: tally.rows, new: tally.rows - tally.updated, updated: tally.updated, first_opened: days.first, last_opened: days.last,
      ignored_columns: plan.ignored, unparsed_dates: unparsed, unclassified,
      has_resolution: found.has("resolved_at") || found.has("closed_at"), has_priority: found.has("priority"),
      has_notes: found.has("resolution_notes"),  // what IT help answers from
      month, ...(plan.match ? { skipped_rows: plan.skipped } : {}),
    },
  };
}

export async function saveSurvey(db: Db, userId: number, id: string, plan: Plan): Promise<Record<string, unknown>> {
  const { filename } = plan;
  const days = (await db.one<Days & { rows: number }>(sql`
    select count(*) as rows, min(v ->> 4) as first, max(v ->> 4) as last, count(v ->> 4) as count from ${staged(id)} s`))!;
  // of an answer that is in the file twice the last one counts
  const saved = await db.values<boolean>(sql`
    insert into survey_results (instance, question, survey, ticket, taken_at, value, low, high)
    select v ->> 0, v ->> 1, v ->> 2, v ->> 3, ((v ->> 4) || '+00')::timestamptz, (v ->> 5)::float, (v ->> 6)::float, (v ->> 7)::float
    from (select distinct on (v ->> 0, v ->> 1) v, at from ${staged(id)} s order by v ->> 0, v ->> 1, at desc) one order by at
    on conflict (org_id, instance, question) do update
    set survey = excluded.survey, ticket = excluded.ticket, taken_at = excluded.taken_at, value = excluded.value, low = excluded.low, high = excluded.high
    returning xmax = 0`);
  const fresh = saved.filter(Boolean).length;
  const [first, last] = [days.first, days.last].map((stamp) => stamp && dayOf(stamp));
  const month = await markDone(db, plan, { first, last, count: days.count });
  await logAction(db, userId, "upload_survey_results", "survey_results", null, { filename, answers: days.rows });
  return {
    id: null, filename, dataset: "survey", row_count: days.rows, created_at: null,
    receipt: {
      dataset: "survey", rows: days.rows, new: fresh, updated: saved.length - fresh, first_opened: first, last_opened: last, ignored_columns: [],
      unparsed_dates: 0, unclassified: 0, has_resolution: false, has_priority: false, has_notes: false, month,
    },
  };
}
