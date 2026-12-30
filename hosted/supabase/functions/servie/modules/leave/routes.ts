// backend/app/routes/leave.py: leave that people report themselves. Nobody approves it.
import type { LeaveIn } from "../../contract/types.ts";
import { atLeast, visibleUserIds } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import { clock } from "../../shared/clock.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { usersOut } from "../../shared/people.ts";
import { and, type Sql, sql } from "../../shared/sql.ts";
import { addDays, daysBetween, utcIso, weekday } from "../../shared/time.ts";
import { type DayPart, entryDays, weekdaysBetween } from "./days.ts";

/** An entry of more than two months is almost surely a slip of the hand. */
const MAX_RANGE_DAYS = 62;
/** The page shows six weeks, from a Monday. */
const GRID_DAYS = 42;

interface Entry {
  id: number;
  user_id: number;
  leave_type: "annual" | "medical" | "planned";
  start_date: string;
  end_date: string;
  day_part: DayPart;
  note: string;
  created_at: string;
}

async function entriesOut(db: Db, entries: readonly Entry[]): Promise<unknown[]> {
  const people = await usersOut(db, entries.map((entry) => entry.user_id));
  return entries.map((entry) => ({
    id: entry.id,
    user: people.get(entry.user_id),
    leave_type: entry.leave_type,
    start_date: entry.start_date,
    end_date: entry.end_date,
    day_part: entry.day_part,
    note: entry.note,
    days: entryDays(entry),
    created_at: utcIso(entry.created_at),
  }));
}

const listed = (db: Db, where: readonly Sql[]) => db.all<Entry>(sql`select * from leave_entries where ${and(where)} order by start_date, id`);

function checkLength(sent: LeaveIn): void {
  if (daysBetween(sent.start_date, sent.end_date) + 1 > MAX_RANGE_DAYS) refuse(400, "One entry can cover two months at most. Split it into shorter ones");
}

/** One change at a time to a person's leave: two at once would not see each other's days. */
const hold = (db: Db, userId: number) => db.run(sql`select 1 from users where id = ${userId} for no key update`);

/** An entry of the same person on the same days. A morning and an afternoon of one day go together. */
async function overlapping(db: Db, userId: number, sent: LeaveIn, except = 0): Promise<Entry | undefined> {
  const near = await db.all<Entry>(sql`select * from leave_entries
    where user_id = ${userId} and start_date <= ${sent.end_date} and end_date >= ${sent.start_date} and id <> ${except} order by id`);
  const halves = (entry: Entry) => [entry.day_part, sent.day_part].sort().join() === "am,pm" &&
    entry.start_date === sent.start_date && entry.end_date === sent.end_date && entry.start_date === entry.end_date;
  return near.find((entry) => !halves(entry));
}

/** The first day of a month written as Python's int() reads its two numbers: 2026-8 will do. */
function firstOf(month: string): string {
  const numbers = month.split("-").map((part) => /^\s*\+?\d+(_\d+)*\s*$/.test(part) ? Number(part.replaceAll("_", "")) : NaN);
  const [year, number] = numbers;
  if (numbers.length !== 2 || !(year >= 1 && year <= 9999 && number >= 1 && number <= 12)) refuse(400, "month must be YYYY-MM");
  return `${String(year).padStart(4, "0")}-${String(number).padStart(2, "0")}-01`;
}

export const routes: Routes = {
  "GET /api/leave": async ({ db, user, access, query }) => {
    const { date_from, date_to, user_id } = query;
    const visible = await visibleUserIds(db, user, "leave", access);
    const where = visible ? [sql`user_id = any(${visible}::int[])`] : [];
    if (date_from) where.push(sql`end_date >= ${date_from}`);
    if (date_to) where.push(sql`start_date <= ${date_to}`);
    if (user_id) where.push(sql`user_id = ${user_id}`);
    return ok(await entriesOut(db, await listed(db, where)));
  },

  "POST /api/leave": async ({ db, user, body }) => {
    checkLength(body);
    await hold(db, user.id);
    const other = await overlapping(db, user.id, body);
    if (other) refuse(409, `This overlaps your ${other.leave_type} leave (${other.start_date} to ${other.end_date}). Choose other dates`);
    const entry = await db.insert<Entry>("leave_entries", { user_id: user.id, ...body });
    await logAction(db, user.id, "report_leave", "leave", entry.id, { type: body.leave_type });
    return ok((await entriesOut(db, [entry]))[0]);
  },

  "PUT /api/leave/{entry_id}": async ({ db, user, path, body }) => {
    await hold(db, user.id);
    const entry = await db.one<Entry>(sql`select * from leave_entries where id = ${path.entry_id} for no key update`);
    if (!entry) refuse(404, "Leave entry not found");
    // whoever manages leave may delete an entry of somebody else, but not change it
    if (entry.user_id !== user.id) refuse(403, "You can only edit your own leave");
    checkLength(body);
    if (await overlapping(db, user.id, body, entry.id)) refuse(409, "This overlaps another of your leave entries. Choose other dates");
    const changed = await db.update<Entry>("leave_entries", entry.id, { ...body });
    await logAction(db, user.id, "update_leave", "leave", entry.id);
    return ok((await entriesOut(db, [changed!]))[0]);
  },

  "DELETE /api/leave/{entry_id}": async ({ db, user, access, path }) => {
    const entry = await db.one<Entry>(sql`select * from leave_entries where id = ${path.entry_id} for update`);
    if (!entry) refuse(404, "Leave entry not found");
    if (entry.user_id !== user.id) {
      const visible = await visibleUserIds(db, user, "leave", access);
      if (!atLeast(access.leave, "manage") || (visible && !visible.includes(entry.user_id))) refuse(403, "You can only manage your own leave");
    }
    await logAction(db, user.id, "delete_leave", "leave", entry.id);
    await db.run(sql`delete from leave_entries where id = ${entry.id}`);
    return ok();
  },

  "GET /api/leave/summary": async ({ db, user, query }) => {
    const year = query.year ?? Number((await clock(db)).today.slice(0, 4));
    const first = `${year}-01-01`, last = `${year}-12-31`;
    const entries = await listed(db, [sql`user_id = ${user.id}`, sql`start_date <= ${last}`, sql`end_date >= ${first}`]);
    const totals = { annual: 0, medical: 0, planned: 0 };
    for (const entry of entries) {
      // of an entry over New Year only the days in this year count
      totals[entry.leave_type] += entry.day_part === "full"
        ? weekdaysBetween(entry.start_date < first ? first : entry.start_date, entry.end_date > last ? last : entry.end_date)
        : entryDays(entry);
    }
    return ok({ year, totals });
  },

  // all that the leave page needs: today, this week, and the weeks that the month's page shows
  "GET /api/leave/board": async ({ db, user, access, query }) => {
    const { today } = await clock(db);
    const first = query.month ? firstOf(query.month) : `${today.slice(0, 7)}-01`;
    const gridStart = addDays(first, -weekday(first)), gridEnd = addDays(gridStart, GRID_DAYS - 1);
    const weekStart = addDays(today, -weekday(today)), weekEnd = addDays(weekStart, 6);
    const visible = await visibleUserIds(db, user, "leave", access);
    const entries = await listed(db, [
      sql`start_date <= ${gridEnd} and end_date >= ${gridStart} or start_date <= ${weekEnd} and end_date >= ${weekStart}`,
      ...(visible ? [sql`user_id = any(${visible}::int[])`] : []),
    ]);
    const shown = await entriesOut(db, entries);
    const within = (from: string, to: string) => shown.filter((_, at) => entries[at].start_date <= to && entries[at].end_date >= from);
    return ok({
      month: first.slice(0, 7),
      today,
      out_today: within(today, today),
      out_this_week: within(weekStart, weekEnd),
      entries: within(gridStart, gridEnd),
    });
  },
};
