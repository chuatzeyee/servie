// Adding and changing assets: the longer routes of backend/app/routes/inventory.py.
import type { AssetIn, AssetPatch, BatchFromTemplateIn } from "../../contract/types.ts";
import { logAction } from "../../shared/audit.ts";
import type { Db, Row } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { checkListed, oneAtATime } from "../../shared/lists.ts";
import { sql } from "../../shared/sql.ts";
import { strip } from "../../shared/text.ts";
import { type Asset, assetOut, assetsOut, lockedAsset, recordMovement, warehouseName } from "./assets.ts";

const TAGS = ["barcode", "rfid_tag"] as const;

async function checkNumber(db: Db, number: string): Promise<void> {
  if (await db.value(sql`select 1 from assets where inventory_number = ${number}`)) refuse(409, "This inventory number is already used");
}

/** A tag is on one asset only. The database has no key for it, so tagging goes one after the other. */
async function checkTags(db: Db, tags: { barcode?: string; rfid_tag?: string }, except = 0): Promise<void> {
  if (tags.barcode || tags.rfid_tag) await oneAtATime(db, "asset tags");
  for (const field of TAGS) {
    const value = tags[field];
    if (!value) continue;
    const column = field === "barcode" ? sql`barcode` : sql`rfid_tag`;
    const other = await db.value(sql`select inventory_number from assets where ${column} = ${value} and id <> ${except} limit 1`);
    if (other !== undefined) refuse(409, `${field.replace("_", " ")} '${value}' is already on ${other}`);
  }
}

export async function createAsset(db: Db, actor: number, body: AssetIn): Promise<unknown> {
  const values = { ...body, inventory_number: strip(body.inventory_number), barcode: strip(body.barcode), rfid_tag: strip(body.rfid_tag) };
  await checkNumber(db, values.inventory_number);
  await warehouseName(db, values.warehouse_id);
  await checkTags(db, values);
  const asset = await db.insert<Asset>("assets", values);
  await checkListed(db, "network", asset.network);
  await recordMovement(db, [asset.id], "created", actor, { to: asset.stage });
  await logAction(db, actor, "create_asset", "asset", asset.id);
  return assetOut(db, asset.id);
}

export async function createFromTemplate(db: Db, actor: number, templateId: number, body: BatchFromTemplateIn): Promise<unknown> {
  const template = await db.one<{ id: number; network: string }>(sql`select id, network from asset_templates where id = ${templateId}`)
    ?? refuse(404, "Template not found");
  await warehouseName(db, body.warehouse_id);
  const numbers = body.inventory_numbers.map(strip).filter(Boolean);
  if (!numbers.length) refuse(400, "Enter at least one inventory number");
  if (new Set(numbers).size !== numbers.length) refuse(400, "An inventory number is in the list twice. Remove one and try again");
  const existing = await db.values<string>(sql`select inventory_number from assets where inventory_number = any(${numbers}::text[])`);
  if (existing.length) refuse(409, `These inventory numbers are already used: ${existing.join(", ")}`);
  const ids = await db.values<number>(sql`
    insert into assets (inventory_number, asset_type, model, os, network, warehouse_id, template_id)
    select n.number, t.asset_type, t.model, t.os, t.network, ${body.warehouse_id}::int, t.id
    from asset_templates t, unnest(${numbers}::text[]) with ordinality n(number, at) where t.id = ${templateId} order by n.at
    returning id`);
  await checkListed(db, "network", template.network);
  await recordMovement(db, ids, "created", actor, { to: "new" });
  await logAction(db, actor, "batch_create_assets", "template", templateId, { count: ids.length });
  return assetsOut(db, ids);
}

/** What was sent, as it is stored. */
function tidied(body: AssetPatch): AssetPatch {
  const changes = { ...body };
  if (changes.inventory_number) changes.inventory_number = strip(changes.inventory_number);
  for (const field of TAGS) if (field in changes) changes[field] = strip(changes[field] ?? "");
  return changes;
}

const NEVER_NULL = ["inventory_number", "network", "asset_type", "warehouse_id"];

async function recordChanges(db: Db, actor: number, old: Asset, oldRoom: string, changes: AssetPatch): Promise<void> {
  if (changes.warehouse_id !== undefined) {
    const room = await warehouseName(db, changes.warehouse_id);
    if (room !== oldRoom) await recordMovement(db, [old.id], "warehouse", actor, { from: oldRoom, to: room });
  }
  if (changes.assigned_to !== undefined && changes.assigned_to !== old.assigned_to) {
    await recordMovement(db, [old.id], "assigned", actor, { from: old.assigned_to, to: changes.assigned_to ?? "" });
  }
  const tagged = TAGS.filter((field) => changes[field] !== undefined && changes[field] !== old[field])
    .map((field) => `${field === "barcode" ? "barcode" : "RFID"} ${changes[field] || "(cleared)"}`);
  if (tagged.length) await recordMovement(db, [old.id], "tagged", actor, { to: tagged.join(", ") });
}

export async function updateAsset(db: Db, actor: number, id: number, body: AssetPatch): Promise<unknown> {
  const old = await lockedAsset(db, id);
  const changes = tidied(body);
  await checkTags(db, { barcode: changes.barcode ?? "", rfid_tag: changes.rfid_tag ?? "" }, id);
  if (changes.inventory_number && changes.inventory_number !== old.inventory_number) await checkNumber(db, changes.inventory_number);
  const oldRoom = await warehouseName(db, old.warehouse_id);
  if (changes.warehouse_id !== undefined) await warehouseName(db, changes.warehouse_id);
  const empty = Object.entries(changes).find(([field, value]) => value === null && NEVER_NULL.includes(field));
  if (empty) refuse(422, `${empty[0]} cannot be null`);
  const now = old as unknown as Row;
  const changed = Object.fromEntries(Object.entries(changes).filter(([field, value]) => value !== now[field]));
  if (Object.keys(changed).length) {
    await db.update("assets", id, changed);
    await db.run(sql`update assets set updated_at = clock_timestamp() where id = ${id}`);
  }
  if (changed.network) await checkListed(db, "network", changed.network as string);
  await recordChanges(db, actor, old, oldRoom, changes);
  await logAction(db, actor, "update_asset", "asset", id, { fields: Object.keys(changes).sort() });
  return assetOut(db, id);
}
