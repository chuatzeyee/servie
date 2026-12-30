// backend/app/routes/keys.py
import type { KeyIn } from "../../contract/types.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { checkListed, getLocked } from "../../shared/lists.ts";
import { isoSql, personSql, sendRows } from "../../shared/rows.ts";
import { sql, type Sql } from "../../shared/sql.ts";
import { WAREHOUSE } from "../inventory/assets.ts";

interface Key {
  id: number;
  site: string;
  label: string;
  copies: number;
}
interface Issue {
  id: number;
  key_id: number;
  returned_at: string | null;
}

const OPEN_ISSUES = sql`(select coalesce(json_agg(json_build_object('id', i.id, 'holder', i.holder, 'issued_by', ${personSql("u")},
    'issued_at', ${isoSql(sql`i.issued_at`)}, 'due_back', i.due_back, 'returned_at', null) order by i.issued_at, i.id), '[]')
  from key_issues i join users u on u.id = i.issued_by_id where i.key_id = k.id and i.returned_at is null)`;

const keys = (where: Sql): Sql => sql`
  select json_build_object('id', k.id, 'registry_no', k.registry_no, 'site', k.site,
    'warehouse', case when w.id is not null then ${WAREHOUSE} end, 'label', k.label, 'code', k.code, 'copies', k.copies,
    'notes', k.notes, 'open_issues', ${OPEN_ISSUES})
  from warehouse_keys k left join warehouses w on w.id = k.warehouse_id
  where ${where} order by k.registry_no nulls last, k.label, k.id`;

const keyOut = (db: Db, id: number) => db.value(keys(sql`k.id = ${id}`));

/** Kept from every other change until this request ends: the last copy is issued once only. */
const lockedKey = (db: Db, id: number) => getLocked<Key>(db, "warehouse_keys", id, "Key");

const openIssues = (db: Db, key: number) =>
  db.value<number>(sql`select count(*) from key_issues where key_id = ${key} and returned_at is null`) as Promise<number>;

async function check(db: Db, { warehouse_id, registry_no }: KeyIn, except = 0): Promise<void> {
  if (warehouse_id !== null && !await db.value(sql`select 1 from warehouses where id = ${warehouse_id}`)) refuse(400, "Unknown warehouse");
  if (registry_no === null) return;
  const other = await db.value(sql`select label from warehouse_keys where registry_no = ${registry_no} and id <> ${except}`);
  if (other !== undefined) refuse(409, `Registry no. ${registry_no} is already '${other}'`);
}

export const routes: Routes = {
  "GET /api/keys": ({ db, query }) =>
    sendRows(db, keys(query.warehouse_id === null ? sql`true` : sql`k.warehouse_id = ${query.warehouse_id}`)),

  "POST /api/keys": async ({ db, user, body }) => {
    await check(db, body);
    const key = await db.insert<Key>("warehouse_keys", { ...body });
    if (key.site) await checkListed(db, "site", key.site);
    await logAction(db, user.id, "create_key", "key", key.id);
    return ok(await keyOut(db, key.id));
  },

  "PUT /api/keys/{key_id}": async ({ db, user, path, body }) => {
    const old = await lockedKey(db, path.key_id);
    await check(db, body, old.id);
    const key = (await db.update<Key>("warehouse_keys", old.id, { ...body }))!;
    if (key.site && key.site !== old.site) await checkListed(db, "site", key.site);
    await logAction(db, user.id, "update_key", "key", key.id);
    return ok(await keyOut(db, key.id));
  },

  "DELETE /api/keys/{key_id}": async ({ db, user, path }) => {
    const { id, label } = await lockedKey(db, path.key_id);
    if (await openIssues(db, id)) refuse(409, "This key is still issued. Return it first");
    await logAction(db, user.id, "delete_key", "key", id, { label });
    await db.run(sql`delete from warehouse_keys where id = ${id}`);
    return ok();
  },

  "POST /api/keys/{key_id}/issue": async ({ db, user, path, body }) => {
    const key = await lockedKey(db, path.key_id);
    if (await openIssues(db, key.id) >= key.copies) refuse(409, "Every copy of this key is issued. Return one first");
    await db.insert("key_issues", { key_id: key.id, holder: body.holder, issued_by_id: user.id, due_back: body.due_back });
    await logAction(db, user.id, "issue_key", "key", key.id, { holder: body.holder });
    return ok(await keyOut(db, key.id));
  },

  "POST /api/keys/issues/{issue_id}/return": async ({ db, user, path }) => {
    const issue = await getLocked<Issue>(db, "key_issues", path.issue_id, "Key issue");
    if (issue.returned_at !== null) refuse(400, "Key already returned");
    await db.run(sql`update key_issues set returned_at = clock_timestamp() where id = ${issue.id}`);
    await logAction(db, user.id, "return_key", "key", issue.key_id);
    return ok(await keyOut(db, issue.key_id));
  },
};
