// The calls by which a file arrives (hosted/README.md, "How files arrive"), which only the hosted
// edition has, described as contract/endpoints.json describes the others. The bodies' types are in wire.ts.
import type { Endpoint } from "../../app.ts";
import type { Node } from "../../shared/validate.ts";

const text = (most: number): Node => ({ t: "str", max_length: most });
const orNull = (of: Node): Node => ({ t: "default", of: { t: "nullable", of }, value: null });
const count: Node = { t: "int", ge: 0, le: 2_000_000 };
const model = (name: string): Node => ({ t: "model", name });
/** The browser's own number for an import. */
const id: Node = { t: "str", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" };
const part: Node = { t: "int", ge: 0, le: 100_000 };

export const endpoints = {
  "POST /api/tickets/import/match": { access: [["tickets", "edit"]], status: 200, path: {}, query: {}, body: { json: { t: "model", name: "ImportMatchIn" } } },
  "POST /api/tickets/import/start": { access: [["tickets", "edit"]], status: 200, path: {}, query: {}, body: { json: { t: "model", name: "ImportStartIn" } } },
  "POST /api/tickets/import/{import_id}/parts/{part}": { access: [["tickets", "edit"]], status: 200, path: { import_id: id, part }, query: {}, body: { json: { t: "model", name: "ImportPartIn" } } },
  "POST /api/tickets/import/{import_id}/finish": { access: [["tickets", "edit"]], status: 201, path: { import_id: id }, query: {} },
} satisfies Record<string, Endpoint>;

const forbid = true, checks: string[] = [];
export const models = {
  DateCountsIn: { forbid, checks, fields: { day_first: count, month_first: count, either: count, clear: count, unreadable: count } },
  MatchColumnIn: { forbid, checks, fields: { name: text(200), dates: orNull(model("DateCountsIn")) } },
  ImportMatchIn: {
    forbid, checks,
    fields: { system: text(100_000), columns: { t: "list", min_length: 1, max_length: 500, of: model("MatchColumnIn") } },
  },
  ImportColumnIn: {
    forbid, checks,
    fields: {
      name: text(32_767), filled: { t: "bool" }, day_first: { t: "bool" }, month_first: { t: "bool" }, dates: orNull(model("DateCountsIn")),
    },
  },
  ImportSheetIn: { forbid, checks, fields: { rows: count, columns: { t: "list", max_length: 20_000, of: model("ImportColumnIn") } } },
  ImportStartIn: {
    forbid, checks,
    fields: {
      id, filename: text(10_000), system: orNull(text(200_000)), mapping: orNull(text(200_000)), date_order: orNull(text(200_000)),
      dataset: orNull(text(200_000)), sheets: { t: "list", max_length: 1000, of: model("ImportSheetIn") },
      skipped: count, long_number: orNull(text(41)),
    },
  },
  // the rows are checked by the part's own code, a thousand cells at a time (parts.ts)
  ImportPartIn: { forbid, checks, fields: { sheet: count, rows: { t: "any" }, names: { t: "any" } } },
};
