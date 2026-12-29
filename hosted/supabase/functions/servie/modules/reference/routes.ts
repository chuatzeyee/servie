// backend/app/routes/reference.py
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { create, type List, remove, rowsOf, update } from "./list.ts";

const networks: List = {
  table: "networks",
  thing: "network",
  fields: { key: "key", name: "name", colour: "colour", classification: "classification", sort: "sort" },
  uses: ({ key }) => ({
    asset: sql`select count(*) from assets where network = ${key}`,
    template: sql`select count(*) from asset_templates where network = ${key}`,
  }),
};

/** Rooms and keys hold a site's name, not its key. */
const sites: List = {
  table: "sites",
  thing: "site",
  fields: { key: "key", name: "name", sort: "sort" },
  uses: ({ name }) => ({
    warehouse: sql`select count(*) from warehouses where building = ${name}`,
    key: sql`select count(*) from warehouse_keys where site = ${name}`,
  }),
  async renamed(db, from, to) {
    await db.run(sql`update warehouses set building = ${to} where building = ${from}`);
    await db.run(sql`update warehouse_keys set site = ${to} where site = ${from}`);
  },
};

const categories: List = {
  table: "task_categories",
  thing: "category",
  fields: { key: "key", name: "label", sort: "sort" },
  uses: ({ key }) => ({ task: sql`select count(*) from tasks where category = ${key}` }),
};

export const routes: Routes = {
  "GET /api/reference": async ({ db }) =>
    ok({ networks: await rowsOf(db, networks), sites: await rowsOf(db, sites), categories: await rowsOf(db, categories) }),

  "POST /api/reference/networks": ({ db, user, body }) => create(db, networks, user.id, body),
  "PATCH /api/reference/networks/{key}": ({ db, user, path, body }) => update(db, networks, user.id, path.key, body),
  "DELETE /api/reference/networks/{key}": ({ db, user, path }) => remove(db, networks, user.id, path.key),

  "POST /api/reference/sites": ({ db, user, body }) => create(db, sites, user.id, body),
  "PATCH /api/reference/sites/{key}": ({ db, user, path, body }) => update(db, sites, user.id, path.key, body),
  "DELETE /api/reference/sites/{key}": ({ db, user, path }) => remove(db, sites, user.id, path.key),

  "POST /api/reference/categories": ({ db, user, body }) => create(db, categories, user.id, body),
  "PATCH /api/reference/categories/{key}": ({ db, user, path, body }) => update(db, categories, user.id, path.key, body),
  "DELETE /api/reference/categories/{key}": ({ db, user, path }) => remove(db, categories, user.id, path.key),
};
