// backend/app/routes/setup.py: the sample data. The setup code itself is left out.
import { assertAdminRemains, MODULES } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import { clock } from "../../shared/clock.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { isConflict, ok, refuse } from "../../shared/errors.ts";
import { settings } from "../../shared/settings.ts";
import { ident, sql } from "../../shared/sql.ts";
import { keyOf } from "./kinds.ts";
import { Sample } from "./sample.ts";
import { build, PEOPLE_ADDED } from "./sample_content.ts";
import { sampleRows, shown, staying } from "./stays.ts";

/** The row of app_meta that only one request can insert: WHOLE, or LEFT after a removal that left some. */
const ADDED = "sample_data", WHOLE = "whole", LEFT = "left";

async function status(db: Db) {
  const mark = await db.value<string>(sql`select value from app_meta where key = ${ADDED}`);
  const rows = mark === undefined ? new Map() : await sampleRows(db);
  return {
    offered: true,
    added: mark === WHOLE || rows.size > 0,
    removed: mark === LEFT && rows.size > 0,
    stays: shown(rows, await staying(db, rows)),
  };
}

/** Of two requests at once the second waits here, and is refused. */
async function claim(db: Db): Promise<void> {
  const again = await db.run(sql`update app_meta set value = ${WHOLE} where key = ${ADDED} and value = ${LEFT}`);
  if (again && !(await sampleRows(db)).size) {
    await db.run(sql`delete from sample_rows`);
  } else if (again || !await db.run(sql`insert into app_meta (key, value) values (${ADDED}, ${WHOLE}) on conflict do nothing`)) {
    refuse(409, "The sample data is already there");
  }
}

export const routes: Routes = {
  "GET /api/setup/sample": async ({ db }) => ok(await status(db)),

  "POST /api/setup/sample": async ({ db, user }) => {
    await claim(db);
    if ((await db.value<number>(sql`select servie.people_left()`))! < PEOPLE_ADDED) refuse(409, "Your organisation has reached its limit of people. Delete an account you no longer need first");
    const off = (await settings(db)).modules_off as string[];
    const sample = new Sample(db, new Set(MODULES.filter((module) => !off.includes(module))), (await clock(db)).today);
    try {
      await db.attempt(() => build(sample));
    } catch (error) {
      if (!isConflict(error)) throw error;
      refuse(409, "Something of yours already has the name of a sample entry. Rename it first.");
    }
    await db.run(sql`insert into sample_rows (table_name, row_key)
      select * from unnest(${sample.noted.map(([table]) => table)}::text[], ${sample.noted.map(([, key]) => key)}::text[])`);
    await logAction(db, user.id, "sample_data_add", "setting");
    return ok(await status(db));
  },

  "DELETE /api/setup/sample": async ({ db, user }) => {
    if (!await db.run(sql`update app_meta set value = ${LEFT} where key = ${ADDED}`)) refuse(404, "There is no sample data");
    const rows = await sampleRows(db, true);
    const stays = await staying(db, rows);
    const going = [...rows].filter(([name]) => !stays.has(name)).map(([, { ref }]) => ref);
    // in any order: what points at what is looked at when all are gone
    await db.run(sql`set constraints all deferred`);
    for (const table of new Set(going.map(([table]) => table))) {
      const keys = going.filter(([of]) => of === table).map(([, key]) => key);
      const type = keyOf(table) === "id" ? sql`int[]` : sql`text[]`;
      await db.run(sql`delete from ${ident(table)} where ${ident(keyOf(table))} = any(${keys}::${type})`);
    }
    await db.run(sql`set constraints all immediate`);
    await db.run(sql`delete from sample_rows where not (table_name || '/' || row_key) = any(${[...stays.keys()]}::text[])`);
    if (!stays.size) await db.run(sql`delete from app_meta where key = ${ADDED}`);
    await assertAdminRemains(db, user);  // a sample person may have been given Admin
    await logAction(db, user.id, "sample_data_remove", "setting");
    return ok(await status(db));
  },
};
