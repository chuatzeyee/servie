// backend/app/routes/dashboard.py: the first page.
import { atLeast } from "../../shared/access.ts";
import { clock } from "../../shared/clock.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { addDays } from "../../shared/time.ts";
import { type Asking, visibleTo } from "../tasks/find.ts";
import { type Brief, briefsOut } from "../tasks/out.ts";

const APPROVAL_DAYS = 14;
const LISTS = ["my_tasks", "overdue", "blocked", "needs_support", "upcoming_approvals"] as const;
type List = typeof LISTS[number];

/** The day that a list is in the order of, before the order in which the tasks were made. */
const DAY: Partial<Record<List, "end_date" | "approval_due">> = {
  my_tasks: "end_date", overdue: "end_date", upcoming_approvals: "approval_due",
};

function ordered(tasks: Brief[], list: List): Brief[] {
  const day = DAY[list];
  const last = "~";  // after every date
  const key = (task: Brief) => day ? task[day] ?? last : "";
  return tasks.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id - b.id);
}

/** What the caller sees of the tasks; nothing at all without access to them. */
async function taskLists(asking: Asking): Promise<Record<string, unknown>> {
  const { db, user, access } = asking;
  if (!atLeast(access.tasks, "view")) return { ...Object.fromEntries(LISTS.map((list) => [list, []])), status_counts: {} };
  const { today } = await clock(db);
  const visible = await visibleTo(asking);
  const rows = await db.all<{ id: number } & Record<List, boolean>>(sql`
    select * from (
      select t.id,
        t.owner_id = ${user.id} or exists (select 1 from task_collaborators c where c.task_id = t.id and c.user_id = ${user.id}) as my_tasks,
        coalesce(t.end_date < ${today}::date, false) as overdue,
        t.status = 'blocked' as blocked,
        t.support_needed <> '' as needs_support,
        coalesce(t.approval_due <= ${addDays(today, APPROVAL_DAYS)}::date, false) as upcoming_approvals
      from tasks t where t.status <> 'done' and ${visible}) open
    where my_tasks or overdue or blocked or needs_support or upcoming_approvals`);
  const tasks = await briefsOut(db, rows.map((row) => row.id));
  const counts = await db.all<{ status: string; count: number }>(
    sql`select t.status, count(*) as count from tasks t where ${visible} group by t.status`);
  return {
    ...Object.fromEntries(LISTS.map((list) => [list, ordered(rows.filter((row) => row[list]).map((row) => tasks.get(row.id)!), list)])),
    status_counts: Object.fromEntries(counts.map(({ status, count }) => [status, count])),
  };
}

const NO_STOCK = { open_storage_loans: 0, asset_count: 0 };

const stock = async (db: Db) => await db.one(sql`
  select (select count(*) from storage_loans where returned_at is null) as open_storage_loans, (select count(*) from assets) as asset_count`);

export const routes: Routes = {
  "GET /api/dashboard": async (c) =>
    ok({ ...await taskLists(c), ...(atLeast(c.access.inventory, "view") ? await stock(c.db) : NO_STOCK) }),
};
