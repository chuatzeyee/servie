import type { Db } from "../../shared/db.ts";
import { isListed } from "../../shared/lists.ts";
import { sql } from "../../shared/sql.ts";

/** Empties a category that nobody picked, when it is not in the list (_drop_unlisted in
 * backend/app/routes/reference.py). Call it when isListed may be: after writing the task. */
export async function dropUnlisted(db: Db, task: { id: number; category: string }): Promise<void> {
  if (task.category && !await isListed(db, "category", task.category)) {
    await db.run(sql`update tasks set category = '', updated_at = clock_timestamp() where id = ${task.id}`);
  }
}
