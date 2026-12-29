// The rules that run by themselves (backend/app/automations.py). `sweep` is safe to repeat: each thing
// is told once a day. The webhook that the self-hosted server also posts to is left out.
import { atLeast, effectiveAccess } from "./access.ts";
import { clock } from "./clock.ts";
import type { Db } from "./db.ts";
import type { NotificationKind } from "./notify.ts";
import type { User } from "./people.ts";
import { sql } from "./sql.ts";
import { accountedThrough, DATASETS, datasetBounds } from "./ticket_dates.ts";
import { addDays, isoWeek, weekday } from "./time.ts";
import { oneAtATime } from "./lists.ts";

/** The longest text of a notification (notify.ts). */
const TEXT = 500;

/** Whether nobody has told this person this about this task today. */
const notTold = (kind: NotificationKind, since: string) => sql`not exists (
  select 1 from notifications n where n.user_id = t.owner_id and n.kind = ${kind} and n.task_id = t.id and n.created_at >= ${since})`;

// Each rule is one statement: after a quiet month there may be thousands of tasks to tell about.

/** Blocked for a week, counted from when it became blocked: raised at the next huddle, and the owner told. */
async function staleBlocked(db: Db, since: string): Promise<{ flagged: number; told: number }> {
  return (await db.one<{ flagged: number; told: number }>(sql`
    with stale as materialized (
      select t.id, t.title, t.owner_id, t.raise_at_huddle, ${notTold("stale_blocked", since)} as tell from tasks t
      where t.status = 'blocked' and coalesce(
        (select max(a.at) from audit_logs a where a.action = 'task_status' and a.entity_type = 'task' and a.entity_id = t.id
           and a.detail::jsonb ->> 'status' = 'blocked'), t.updated_at) < now() - interval '7 days'),
    flagged as (
      update tasks t set raise_at_huddle = true, updated_at = clock_timestamp() from stale s where t.id = s.id and not s.raise_at_huddle returning t.id),
    noted as (
      insert into audit_logs (action, entity_type, entity_id, detail) select 'auto_flag_stale_blocked', 'task', id, '{}' from flagged order by id),
    told as (
      insert into notifications (user_id, kind, text, task_id)
      select owner_id, 'stale_blocked', left('Blocked for over a week: ' || title, ${TEXT}), id from stale where tell order by id returning 1)
    select (select count(*) from flagged) as flagged, (select count(*) from told) as told`))!;
}

/** An approval that is due within three days. */
const approvals = (db: Db, today: string, since: string): Promise<number> => db.run(sql`
  insert into notifications (user_id, kind, text, task_id)
  select t.owner_id, 'approval_due',
    left(coalesce(nullif(t.approval_needed, ''), 'Approval') || ' due ' || t.approval_due || ': ' || t.title, ${TEXT}), t.id
  from tasks t
  where t.approval_due between ${today} and ${addDays(today, 3)} and t.status <> 'done' and ${notTold("approval_due", since)} order by t.id`);

/** Keys that are out past their day, noted once a day. */
const overdueKeys = (db: Db, today: string, since: string): Promise<number> => db.run(sql`
  insert into audit_logs (action, entity_type, entity_id, detail)
  select 'key_overdue_posted', 'key_issue', i.id, '{}' from key_issues i
  where i.returned_at is null and i.due_back < ${today} and not exists (
    select 1 from audit_logs a where a.action = 'key_overdue_posted' and a.entity_type = 'key_issue' and a.entity_id = i.id and a.at >= ${since})
  order by i.id`);

/** Whether last week, Monday to Sunday, is uploaded whole: incidents always, walk-ups where there are any. */
async function digestText(db: Db, weekStart: string): Promise<string> {
  const lastSunday = addDays(weekStart, -1);
  const { week } = isoWeek(lastSunday);
  const bounds = await datasetBounds(db);
  const through = DATASETS.filter((d) => d === "incident" || bounds[d].last).map((d) => accountedThrough(d, bounds[d].last));
  return through.every((day) => day !== null && day >= lastSunday)
    ? `Week ${week} ticket digest is ready to review and send`
    : `Week ${week} digest: last week's exports aren't uploaded yet`;
}

/** Once a week, for everyone who manages tickets: last week's digest. Returns how many were told. */
export async function digestReminder(db: Db): Promise<number> {
  const { today, dayStart } = await clock(db);
  const weekStart = addDays(today, -weekday(today));
  const waiting = await db.all<User>(sql`select u.* from users u where u.status = 'active' and not exists (
    select 1 from notifications n where n.user_id = u.id and n.kind = 'ticket_digest' and n.created_at >= ${dayStart(weekStart)}) order by u.id`);
  if (!waiting.length) return 0;
  const access = await effectiveAccess(db, waiting);
  const managers = waiting.filter((person) => atLeast(access.get(person.id)?.tickets, "manage")).map((person) => person.id);
  if (managers.length) {
    await db.run(sql`insert into notifications (user_id, kind, text, created_at)
      select id, 'ticket_digest', ${await digestText(db, weekStart)}, ${db.now.toISOString()} from unnest(${managers}::int[]) as id`);
  }
  return managers.length;
}

export async function sweep(db: Db): Promise<Record<string, number>> {
  await oneAtATime(db, "sweep");  // two pages that open together would both tell everybody
  const { today, dayStart } = await clock(db);
  const since = dayStart(today);
  const blocked = await staleBlocked(db, since);
  const approaching = await approvals(db, today, since);
  return {
    stale_blocked_flagged: blocked.flagged,
    notifications_sent: blocked.told + approaching,
    overdue_keys_posted: await overdueKeys(db, today, since),
    digest_notified: await digestReminder(db),
  };
}
