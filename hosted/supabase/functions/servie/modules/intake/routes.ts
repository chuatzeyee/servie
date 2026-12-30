// backend/app/routes/intake.py
import { atLeast, effectiveAccess, requireModuleOn } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { push } from "../../shared/notify.ts";
import type { User } from "../../shared/people.ts";
import { settings } from "../../shared/settings.ts";
import { sql } from "../../shared/sql.ts";
import { utcIso } from "../../shared/time.ts";

interface IntakeRequest {
  id: number;
  requester_name: string;
  requester_email: string;
  location: string;
  summary: string;
  detail: string;
  status: string;
  converted_task_id: number | null;
  created_at: string;
}

/** The form is open to the world, and the limit of five a minute is counted in each worker only. So an
 * organisation takes in no more than this in an hour, whoever sends it. */
const MOST_AN_HOUR = 100;

async function checkFlood(db: Db): Promise<void> {
  await db.run(sql`select servie.check_room()`);
  const lately = await db.value<number>(sql`select count(*) from intake_requests where created_at > clock_timestamp() - interval '1 hour'`);
  if (lately! >= MOST_AN_HOUR) refuse(429, "Too many requests. Wait a while and try again");
}

const firstChars = (text: string, most: number) => [...text].slice(0, most).join("");

/** The request, held for this transaction: of two people who handle it at once, the second is told so. */
async function waiting(db: Db, id: number): Promise<IntakeRequest> {
  const request = await db.one<IntakeRequest>(sql`select * from intake_requests where id = ${id} for update`);
  if (!request) refuse(404, "Request not found");
  if (request.status !== "new") refuse(409, "Request already handled");
  return request;
}

export const routes: Routes = {
  /** Public: the organisation is the one of the address that the page names. */
  "POST /api/intake": async ({ db, body }) => {
    await requireModuleOn(db, "requests");
    await checkFlood(db);
    const request = await db.insert<IntakeRequest>("intake_requests", {
      requester_name: body.requester_name.trim(), requester_email: body.requester_email.toLowerCase().trim(),
      location: body.location.trim(), summary: body.summary.trim(), detail: body.detail,
    });
    await logAction(db, null, "intake_submitted", "intake", request.id);
    // only those who manage requests, so that a stranger cannot fill everybody's notifications
    const active = await db.all<User>(sql`select * from users where status = 'active' order by id`);
    const access = await effectiveAccess(db, active);
    for (const person of active.filter(({ id }) => atLeast(access.get(id)?.requests, "manage"))) {
      await push(db, person.id, "request_new", `New IT request from ${request.requester_name}: ${request.summary}`);
    }
    return ok({ id: request.id, message: `Request received. The ${(await settings(db)).short_name} team will be in touch.` });
  },

  "GET /api/intake": async ({ db, query }) => {
    const wanted = query.status_filter ? sql`where status = ${query.status_filter}` : sql``;
    const rows = await db.all<IntakeRequest>(sql`select id, requester_name, requester_email, location, summary, detail, status,
      converted_task_id, created_at from intake_requests ${wanted} order by created_at desc`);
    return ok(rows.map((row) => ({ ...row, created_at: utcIso(row.created_at) })));
  },

  "POST /api/intake/{request_id}/accept": async ({ db, user, path }) => {
    const request = await waiting(db, path.request_id);
    if ((await settings(db)).modules_off.includes("tasks")) {  // accepted without a task, which nobody could open
      await db.run(sql`update intake_requests set status = 'accepted' where id = ${request.id}`);
      await logAction(db, user.id, "intake_accepted", "intake", request.id);
      return ok({ task_id: null });
    }
    const from = `${request.requester_name} (${request.requester_email})`;
    const task = await db.insert<{ id: number }>("tasks", {
      title: firstChars(request.summary, 300),
      description: `IT request from ${from}${request.location && `, ${request.location}`}${request.detail && `\n\n${request.detail}`}`,
      // the category that nobody picked counts only where it is listed
      category: await db.value<string>(sql`select key from task_categories where key = 'request'`) ?? "",
      owner_id: user.id, external_stakeholders: from,
    });
    await db.run(sql`update intake_requests set status = 'accepted', converted_task_id = ${task.id} where id = ${request.id}`);
    await logAction(db, user.id, "intake_accepted", "intake", request.id, { task_id: task.id });
    return ok({ task_id: task.id });
  },

  "POST /api/intake/{request_id}/decline": async ({ db, user, path }) => {
    const request = await waiting(db, path.request_id);
    await db.run(sql`update intake_requests set status = 'declined' where id = ${request.id}`);
    await logAction(db, user.id, "intake_declined", "intake", request.id);
    return ok();
  },
};
