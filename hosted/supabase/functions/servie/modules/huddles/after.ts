// What comes out of a huddle: its minutes, and what is to be done.
import { minutes } from "../../ai/provider.ts";
import { requireModuleOn } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import { clock } from "../../shared/clock.ts";
import { afterwards, type Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { usersOut } from "../../shared/people.ts";
import { sql } from "../../shared/sql.ts";
import { dropUnlisted } from "../tasks/category.ts";
import { utcIso } from "../../shared/time.ts";
import type { Task } from "../tasks/out.ts";
import { builtIn } from "./minutes.ts";
import { huddleToRead } from "./out.ts";

const TITLE_LENGTH = 300;

interface MinutesRow {
  id: number;
  huddle_id: number;
  raw_transcript: string;
  cleaned_minutes: string;
  model_used: string;
  created_at: string;
}
interface ActionItem {
  id: number;
  huddle_id: number;
  text: string;
  assignee_id: number | null;
  converted_task_id: number | null;
}

const minutesOut = ({ id, huddle_id, raw_transcript, cleaned_minutes, model_used, created_at }: MinutesRow) =>
  ({ id, huddle_id, raw_transcript, cleaned_minutes, model_used, created_at: utcIso(created_at) });

async function actionItemsOut(db: Db, items: readonly ActionItem[]): Promise<unknown[]> {
  const people = await usersOut(db, items.map((item) => item.assignee_id));
  return items.map(({ id, huddle_id, text, assignee_id, converted_task_id }) =>
    ({ id, huddle_id, text, assignee: people.get(assignee_id ?? 0) ?? null, converted_task_id }));
}

export const after: Routes = {
  "POST /api/huddles/{huddle_id}/minutes": async ({ db, user, path, body, request }) => {
    const { title } = await huddleToRead(db, path.huddle_id);
    const { today } = await clock(db);
    return afterwards(async (again) => {
      // whatever goes wrong with the service, the notes are not lost
      const written = await minutes(body.raw_transcript, { title, again, request }).catch((error) => {
        console.warn("AI minutes failed, using the built-in version:", error instanceof Error ? error.name : "");
        return null;
      }) ?? builtIn(body.raw_transcript, title, today);
      return await again(async (db) => {
        const huddle = await huddleToRead(db, path.huddle_id);
        const row = await db.insert<MinutesRow>("huddle_minutes", {
          huddle_id: huddle.id, raw_transcript: body.raw_transcript, cleaned_minutes: written.cleaned, model_used: written.model,
        });
        await db.run(sql`insert into action_items (huddle_id, text)
          select ${huddle.id}, text from unnest(${written.actions}::text[]) with ordinality as sent (text, at) order by at`);
        await logAction(db, user.id, "create_minutes", "huddle", huddle.id);
        return ok(minutesOut(row));
      });
    });
  },

  "GET /api/huddles/{huddle_id}/minutes": async ({ db, path }) => {
    await huddleToRead(db, path.huddle_id);
    const rows = await db.all<MinutesRow>(sql`select * from huddle_minutes where huddle_id = ${path.huddle_id} order by created_at desc, id desc`);
    return ok(rows.map(minutesOut));
  },

  "GET /api/huddles/{huddle_id}/action-items": async ({ db, path }) => {
    await huddleToRead(db, path.huddle_id);
    return ok(await actionItemsOut(db, await db.all<ActionItem>(sql`select * from action_items where huddle_id = ${path.huddle_id} order by id`)));
  },

  "POST /api/huddles/{huddle_id}/action-items": async ({ db, path, body }) => {
    await huddleToRead(db, path.huddle_id);
    const item = await db.insert<ActionItem>("action_items", { huddle_id: path.huddle_id, text: body.text, assignee_id: body.assignee_id });
    return ok((await actionItemsOut(db, [item]))[0]);
  },

  "POST /api/huddles/action-items/{item_id}/to-task": async ({ db, user, path }) => {
    await requireModuleOn(db, "tasks");
    // held, so that two at once do not both make a task of it
    const item = await db.one<ActionItem>(sql`select * from action_items where id = ${path.item_id} for no key update`);
    if (!item) refuse(404, "Action item not found");
    if (item.converted_task_id !== null) refuse(409, "Already converted to a task");
    const task = await db.insert<Task>("tasks", {
      title: [...item.text].slice(0, TITLE_LENGTH).join(""), category: "other", owner_id: item.assignee_id ?? user.id,
    });
    await dropUnlisted(db, task);
    await db.run(sql`update action_items set converted_task_id = ${task.id} where id = ${item.id}`);
    await logAction(db, user.id, "action_to_task", "task", task.id, { action_item: item.id });
    return ok({ task_id: task.id });
  },
};
