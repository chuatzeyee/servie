// Huddles as the API writes them (schemas.HuddleOut), and what of a task a viewer may see in one.
import { atLeast, ownGrants } from "../../shared/access.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import type { User } from "../../shared/people.ts";
import { settings } from "../../shared/settings.ts";
import { type Sql, sql } from "../../shared/sql.ts";
import { briefsOut } from "../tasks/out.ts";

const HIDDEN_TASK = "A task you do not have access to";

export interface Huddle {
  id: number;
  title: string;
  scheduled_for: string | null;
  status: "draft" | "live" | "ended";
  created_by_id: number;
}
interface Item {
  id: number;
  position: number;
  source: "shortlist" | "auto" | "adhoc";
  task_id: number | null;
  title: string;
  notes: string;
}

const COLUMNS = sql`id, title, scheduled_for, status, created_by_id`;

/** Whether the viewer's own access hides Tasks, switched on or not. */
export const tasksHidden = async (db: Db, viewer: User): Promise<boolean> =>
  !atLeast((await ownGrants(db, [viewer])).get(viewer.id)!.tasks, "view");

async function find(db: Db, id: number, lock: Sql): Promise<Huddle> {
  return await db.one<Huddle>(sql`select ${COLUMNS} from huddles where id = ${id} ${lock}`) ?? refuse(404, "Huddle not found");
}

export const huddleToRead = (db: Db, id: number) => find(db, id, sql``);

/** The huddle, held until the transaction ends: its agenda has an order, and one at a time changes it. */
export const huddleToChange = (db: Db, id: number) => find(db, id, sql`for no key update`);

/** Without the tasks themselves while Tasks is switched off. Somebody whose own access hides Tasks also
 * gets no title or notes of an item made from one, since those are often copied from it. The scope of
 * `tasks` does not apply: an agenda is a screen that the whole team shares. */
async function huddlesOut(db: Db, huddles: readonly Huddle[], viewer: User): Promise<unknown[]> {
  const items = await db.all<Item & { huddle_id: number }>(sql`
    select huddle_id, id, position, source, task_id, title, notes from huddle_items
    where huddle_id = any(${huddles.map((huddle) => huddle.id)}::int[]) order by position, id`);
  const hidden = await tasksHidden(db, viewer);
  const off = (await settings(db)).modules_off.includes("tasks");
  const tasks = await briefsOut(db, hidden || off ? [] : items.flatMap((item) => item.task_id ?? []));
  const agendas = new Map<number, unknown[]>(huddles.map((huddle) => [huddle.id, []]));
  for (const { huddle_id, ...item } of items) {
    agendas.get(huddle_id)!.push(hidden && item.task_id
      ? { ...item, task_id: null, task: null, title: HIDDEN_TASK, notes: "" }
      : { ...item, task: tasks.get(item.task_id ?? 0) ?? null });
  }
  return huddles.map((huddle) => ({ ...huddle, items: agendas.get(huddle.id) }));
}

export const huddleOut = async (db: Db, id: number, viewer: User): Promise<unknown> =>
  (await huddlesOut(db, [await huddleToRead(db, id)], viewer))[0];

export const allHuddles = async (db: Db, viewer: User): Promise<unknown[]> =>
  await huddlesOut(db, await db.all<Huddle>(sql`select ${COLUMNS} from huddles order by created_at desc, id desc`), viewer);
