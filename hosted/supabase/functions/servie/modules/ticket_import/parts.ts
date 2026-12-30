// A file arrives in parts: start, each part, finish (hosted/README.md, "How files arrive"). Nothing of it is
// a ticket before the end, and each call may be sent again.
import type { Nothing } from "../../contract/types.ts";
import type { Route } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { oneAtATime } from "../../shared/lists.ts";
import { sql } from "../../shared/sql.ts";
import { isCell } from "./cells.ts";
import type { endpoints as described } from "./endpoints.ts";
import type { Asked, MatchIn, PartIn, StartIn } from "./wire.ts";
import { changedSince, FULL, roomFor, saveSurvey, saveTickets, tooMany } from "./finish.ts";
import { propose } from "./match.ts";
import { type Plan, planOf } from "./plan.ts";
import { PEOPLE, prepareAnswers, prepareTickets, STORED } from "./prepare.ts";

export { endpoints } from "./endpoints.ts";

/** Rows in a part, which keeps one far below the processor time that a worker has. */
const PART_ROWS = 500;
const MOST_NAMES = 100_000;
/** Imports of an organisation that may lie unfinished; one that nobody has touched for a while makes room. */
const MOST_OPEN = 3;
const TURN = "ticket import";
const BUSY = "Another import is running. Try again in a minute.";

interface Started {
  user_id: number;
  plan: Plan;
  rows: number;
  answer: Record<string, unknown> | null;
}
interface Inputs {
  "POST /api/tickets/import/match": { path: Nothing; query: Nothing; body: MatchIn };
  "POST /api/tickets/import/start": { path: Nothing; query: Nothing; body: StartIn };
  "POST /api/tickets/import/{import_id}/parts/{part}": { path: { import_id: string; part: number }; query: Nothing; body: PartIn };
  "POST /api/tickets/import/{import_id}/finish": { path: { import_id: string }; query: Nothing; body: undefined };
}

const place = (column: string) => STORED.indexOf(column);

const asked = (id: string, plan: Plan): Asked => ({
  id, part_rows: PART_ROWS,
  sheets: plan.sheets.map(({ sheet, columns, fields }) => ({ sheet, columns, people: columns.filter((_, i) => PEOPLE.includes(fields[i])) })),
});

/** The caller's own import. Somebody else's is not told apart from none. */
async function started(db: Db, id: string, userId: number, lock = sql``): Promise<Started> {
  return await db.one<Started>(sql`select user_id, plan, rows, answer from ticket_imports where id = ${id} and user_id = ${userId} ${lock}`) ??
    refuse(404, "This import can't be found. Import the file again.");
}

function checkRows(part: PartIn, width: number): void {
  const { rows, names } = part;
  const good = Array.isArray(rows) && rows.length > 0 && rows.length <= PART_ROWS &&
    rows.every((row) => Array.isArray(row) && row.length === width && row.every(isCell)) &&
    Array.isArray(names) && names.length <= MOST_NAMES && names.every((name) => typeof name === "string");
  if (!good) refuse(422, "A part is up to 500 rows of the columns asked for, with the names of the file");
}

export const routes: { [K in keyof typeof described]: Route<Inputs[K]> } = {
  "POST /api/tickets/import/match": async ({ db, body }) => ok(await propose(db, body)),

  "POST /api/tickets/import/start": async ({ db, user, body }) => {
    const plan = planOf(body);
    await oneAtATime(db, TURN);  // it looks at how much room there is, and so does a finish
    const before = await db.one<Started>(sql`select user_id, plan, rows, answer from ticket_imports where id = ${body.id}`);
    if (before) {
      if (before.user_id !== user.id || JSON.stringify(before.plan) !== JSON.stringify(plan)) refuse(409, "This import was started for another file. Import this one again");
      return ok(asked(body.id, plan));
    }
    const { left, full } = await roomFor(db);
    if (full) refuse(503, FULL);
    if (plan.kind === "tickets" && plan.rows > left) tooMany(left, plan.rows);
    await db.run(sql`delete from ticket_imports where touched_at < clock_timestamp() - case when answer is null then interval '10 minutes' else interval '1 day' end`);
    if ((await db.value<number>(sql`select count(*) from ticket_imports where answer is null`))! >= MOST_OPEN) refuse(503, BUSY);
    await db.insert("ticket_imports", { id: body.id, user_id: user.id, plan: JSON.stringify(plan), rows: plan.rows });
    return ok(asked(body.id, plan));
  },

  "POST /api/tickets/import/{import_id}/parts/{part}": async ({ db, user, path, body }) => {
    const { plan, answer } = await started(db, path.import_id, user.id);
    const sheet = plan.sheets.find((one) => one.sheet === body.sheet) ?? refuse(422, "This sheet was not asked for");
    checkRows(body, sheet.fields.length);
    const done = ok({ part: path.part, rows: body.rows.length });
    if (answer) return done;  // sent again after the end: it is in
    const ready = plan.kind === "survey" ? await prepareAnswers(db, sheet, body) : await prepareTickets(db, plan, sheet, body);
    const rows = JSON.stringify(ready.rows);
    const passages = plan.kind === "survey" ? null : JSON.stringify(await db.value(sql`select servie.import_passages(${rows}, ${place("description")}, ${place("resolution_notes")}, ${place("caller")}, ${place("assigned_to")})`));
    // the row of the import is held from here: a finish at the same moment waits for this part, or this part finds it finished
    if ((await started(db, path.import_id, user.id, sql`for update`)).answer) return done;
    await db.run(sql`update ticket_imports set touched_at = clock_timestamp() where id = ${path.import_id}`);
    await db.run(sql`
      insert into ticket_import_parts (import_id, part, count, rows, people, passages, unparsed)
      values (${path.import_id}, ${path.part}, ${body.rows.length}, ${rows}, ${JSON.stringify(ready.people)}, ${passages}, ${ready.unparsed})
      on conflict (org_id, import_id, part) do update
      set count = excluded.count, rows = excluded.rows, people = excluded.people, passages = excluded.passages, unparsed = excluded.unparsed`);
    return done;
  },

  "POST /api/tickets/import/{import_id}/finish": async ({ db, user, path }) => {
    const id = path.import_id;
    await oneAtATime(db, TURN);
    const { plan, rows, answer } = await started(db, id, user.id, sql`for update`);
    if (answer) return ok(answer);
    const sent = (await db.one<{ rows: number; unparsed: number }>(
      sql`select coalesce(sum(count), 0)::int as rows, coalesce(sum(unparsed), 0)::int as unparsed from ticket_import_parts where import_id = ${id}`))!;
    if (sent.rows !== rows) refuse(409, `Only ${sent.rows.toLocaleString("en-US")} of ${rows.toLocaleString("en-US")} rows have arrived. Import the file again.`);
    // what a slimmer file does not say was read from the tickets as they were then
    if (plan.kind === "tickets" && plan.sheets.some((sheet) => sheet.missing.length) && await changedSince(db, id, plan)) {
      refuse(409, "Some of these tickets were imported at the same time from another file. Import this one again.");
    }
    const made = plan.kind === "survey" ? await saveSurvey(db, user.id, id, plan) : await saveTickets(db, user.id, id, plan, sent.unparsed);
    const { left, full } = await roomFor(db);
    if (full) refuse(503, FULL);
    if (left < 0) tooMany(left + rows, rows);
    await db.run(sql`update ticket_imports set answer = ${JSON.stringify(made)}, touched_at = clock_timestamp() where id = ${id}`);
    await db.run(sql`delete from ticket_import_parts where import_id = ${id}`);
    return ok(made);
  },
};
