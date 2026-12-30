// The rooms that assets and keys are in, and the templates that assets are made from.
import type { TemplateIn } from "../../contract/types.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { checkListed, getLocked, refuseIfUsed } from "../../shared/lists.ts";
import { sql } from "../../shared/sql.ts";

interface Warehouse {
  id: number;
  name: string;
  building: string;
  room: string;
  note: string;
}
type Template = TemplateIn & { id: number };

const warehouseOut = ({ id, name, building, room, note }: Warehouse) => ({ id, name, building, room, note });
const templateOut = ({ id, name, network, asset_type, model, os, notes, is_project_template, project_name }: Template) =>
  ({ id, name, network, asset_type, model, os, notes, is_project_template, project_name });

async function checkRoomName(db: Db, name: string): Promise<void> {
  if (await db.value(sql`select 1 from warehouses where name = ${name}`)) refuse(409, "Another warehouse has this name. Choose another name");
}

async function checkTemplateName(db: Db, name: string): Promise<void> {
  if (await db.value(sql`select 1 from asset_templates where name = ${name}`)) refuse(409, "Another template has this name. Choose another name");
}

export const roomRoutes: Routes = {
  "GET /api/inventory/warehouses": async ({ db }) =>
    ok((await db.all<Warehouse>(sql`select * from warehouses order by building, name`)).map(warehouseOut)),

  "POST /api/inventory/warehouses": async ({ db, user, body }) => {
    await checkRoomName(db, body.name);
    const room = await db.insert<Warehouse>("warehouses", { ...body });
    await checkListed(db, "site", room.building);
    await logAction(db, user.id, "create_warehouse", "warehouse", room.id);
    return ok(warehouseOut(room));
  },

  "PATCH /api/inventory/warehouses/{warehouse_id}": async ({ db, user, path, body }) => {
    const old = await getLocked<Warehouse>(db, "warehouses", path.warehouse_id, "Warehouse");
    const empty = Object.entries(body).find(([, value]) => value === null);
    if (empty) refuse(422, `${empty[0]} cannot be null`);
    if (body.name && body.name !== old.name) await checkRoomName(db, body.name);
    const room = (await db.update<Warehouse>("warehouses", old.id, { ...body }))!;
    if (room.building !== old.building) await checkListed(db, "site", room.building);
    await logAction(db, user.id, "update_warehouse", "warehouse", room.id, { fields: Object.keys(body).sort() });
    return ok(warehouseOut(room));
  },

  /** Only an unused room. Its uses are counted before the delete, which would take its keys and their
   * history along; the lock keeps new ones out meanwhile. */
  "DELETE /api/inventory/warehouses/{warehouse_id}": async ({ db, user, path }) => {
    const { id, name } = await getLocked<Warehouse>(db, "warehouses", path.warehouse_id, "Warehouse");
    refuseIfUsed((await db.one<Record<string, number>>(sql`select
      (select count(*) from assets where warehouse_id = ${id}) as asset,
      (select count(*) from warehouse_keys where warehouse_id = ${id}) as key,
      (select count(*) from stocktake_sessions where warehouse_id = ${id}) as stocktake`))!);
    await logAction(db, user.id, "delete_warehouse", "warehouse", id, { name });
    await db.run(sql`delete from warehouses where id = ${id}`);
    return ok();
  },

  "GET /api/inventory/templates": async ({ db }) =>
    ok((await db.all<Template>(sql`select * from asset_templates order by name`)).map(templateOut)),

  "POST /api/inventory/templates": async ({ db, user, body }) => {
    await checkTemplateName(db, body.name);
    const template = await db.insert<Template>("asset_templates", { ...body });
    await checkListed(db, "network", template.network);
    await logAction(db, user.id, "create_template", "template", template.id);
    return ok(templateOut(template));
  },

  "PUT /api/inventory/templates/{template_id}": async ({ db, user, path, body }) => {
    const old = await getLocked<Template>(db, "asset_templates", path.template_id, "Template");
    if (body.name !== old.name) await checkTemplateName(db, body.name);
    const template = (await db.update<Template>("asset_templates", old.id, { ...body }))!;
    if (template.network !== old.network) await checkListed(db, "network", template.network);
    await logAction(db, user.id, "update_template", "template", template.id);
    return ok(templateOut(template));
  },

  "DELETE /api/inventory/templates/{template_id}": async ({ db, user, path }) => {
    const { id, name } = await getLocked<Template>(db, "asset_templates", path.template_id, "Template");
    if (await db.value(sql`select id from assets where template_id = ${id} limit 1`)) refuse(409, "Some assets still use this template. Give them another one first");
    await logAction(db, user.id, "delete_template", "template", id, { name });
    await db.run(sql`delete from asset_templates where id = ${id}`);
    return ok();
  },
};
