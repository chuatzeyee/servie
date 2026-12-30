// backend/app/routes/inventory.py
import { atLeast } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { midSentence } from "../../shared/profile.ts";
import { sendRows } from "../../shared/rows.ts";
import { and, sql } from "../../shared/sql.ts";
import { strip } from "../../shared/text.ts";
import values from "../../contract/values.json" with { type: "json" };
import { ASSET, assetOut, ASSETS, lockedAsset, movementsOf, recordMovement, type Stage } from "./assets.ts";
import { createAsset, createFromTemplate, updateAsset } from "./changes.ts";
import { loanRoutes } from "./loans.ts";
import { roomRoutes } from "./rooms.ts";

/** One after the other, with a way through repair and one back. */
const NEXT: Record<Stage, Stage[]> = {
  new: ["imaging"],
  imaging: ["ready"],
  ready: ["deployed"],
  deployed: ["repair", "returned"],
  repair: ["ready", "written_off"],
  returned: ["imaging", "written_off"],
  written_off: [],
};

export const routes: Routes = {
  ...roomRoutes,
  ...loanRoutes,

  "GET /api/inventory/assets": ({ db, query }) => {
    const { warehouse_id, network, stage, is_storage_device, q } = query;
    const like = `%${q}%`;
    const where = [
      ...(warehouse_id !== null ? [sql`a.warehouse_id = ${warehouse_id}`] : []),
      ...(network !== null ? [sql`a.network = ${network}`] : []),
      ...(stage !== null ? [sql`a.stage = ${stage}`] : []),
      ...(is_storage_device !== null ? [sql`a.is_storage_device = ${is_storage_device}`] : []),
      ...(q ? [sql`a.inventory_number ilike ${like} or a.serial_number ilike ${like} or a.model ilike ${like}
        or a.assigned_to ilike ${like} or a.barcode ilike ${like} or a.rfid_tag ilike ${like}`] : []),
    ];
    return sendRows(db, sql`select ${ASSET} from ${ASSETS} where ${and(where)} order by a.inventory_number`);
  },

  /** The asset that a scanned code is on: its barcode counts first, then its tag, then its number. */
  "GET /api/inventory/scan/{code:path}": async ({ db, path }) => {
    const code = strip(path["code"]);
    if (!code) refuse(400, "Enter a code");
    const id = await db.value<number>(sql`select id from (
        select 1 as place, id from assets where barcode = ${code} union all
        select 2, id from assets where rfid_tag = ${code} union all
        select 3, id from assets where inventory_number = ${code}) found order by place, id limit 1`);
    return ok(await assetOut(db, id ?? refuse(404, `No asset matches '${code}'`)));
  },

  "GET /api/inventory/assets/{asset_id}/movements": async ({ db, path }) => {
    if (!await db.value(sql`select 1 from assets where id = ${path.asset_id}`)) refuse(404, "Asset not found");
    return sendRows(db, movementsOf(path.asset_id));
  },

  "POST /api/inventory/assets": async ({ db, user, body }) => ok(await createAsset(db, user.id, body)),

  "POST /api/inventory/assets/from-template/{template_id}": async ({ db, user, path, body }) =>
    ok(await createFromTemplate(db, user.id, path.template_id, body)),

  "PATCH /api/inventory/assets/{asset_id}": async ({ db, user, path, body }) => ok(await updateAsset(db, user.id, path.asset_id, body)),

  "POST /api/inventory/assets/{asset_id}/stage": async ({ db, user, access, path, body }) => {
    const { id, stage } = await lockedAsset(db, path.asset_id);
    if (body.override) {
      if (!atLeast(access.inventory, "manage")) refuse(403, "Only managers can override stages");
    } else if (!NEXT[stage].includes(body.stage)) refuse(400, `This asset can't go from ${stage} to ${body.stage}`);
    await logAction(db, user.id, body.override ? "stage_override" : "stage_change", "asset", id, { from: stage, to: body.stage });
    await recordMovement(db, [id], "stage", user.id, { from: stage, to: body.stage, note: body.override ? "manager override" : "" });
    if (stage !== body.stage) await db.run(sql`update assets set stage = ${body.stage}, updated_at = clock_timestamp() where id = ${id}`);
    return ok(await assetOut(db, id));
  },

  "DELETE /api/inventory/assets/{asset_id}": async ({ db, user, path }) => {
    const { id, inventory_number } = await lockedAsset(db, path.asset_id);
    if (await db.value(sql`select 1 from storage_loans where asset_id = ${id} limit 1`)) {
      refuse(409, `This asset has ${midSentence(values.org_defaults.storage_item)} loans in its history. Archive it instead`);
    }
    await logAction(db, user.id, "delete_asset", "asset", id, { inventory_number });
    await db.run(sql`delete from assets where id = ${id}`);
    return ok();
  },
};
