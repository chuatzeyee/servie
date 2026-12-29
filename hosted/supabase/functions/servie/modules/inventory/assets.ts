// An asset as the API writes it, and its history (backend/app/movements.py).
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { getLocked } from "../../shared/lists.ts";
import { isoSql, personSql } from "../../shared/rows.ts";
import { sql, type Sql } from "../../shared/sql.ts";

export type Stage = "new" | "imaging" | "ready" | "deployed" | "repair" | "returned" | "written_off";
export type MovementKind = "created" | "stage" | "warehouse" | "assigned" | "tagged" | "loan_out" | "loan_return" | "sighted";

export interface Asset {
  id: number;
  inventory_number: string;
  network: string;
  stage: Stage;
  warehouse_id: number;
  assigned_to: string;
  is_storage_device: boolean;
  barcode: string;
  rfid_tag: string;
}

/** Of the row `w` of warehouses. */
export const WAREHOUSE = sql`json_build_object('id', w.id, 'name', w.name, 'building', w.building, 'room', w.room, 'note', w.note)`;

/** Of the rows `a` of assets and `w` of its warehouse. */
export const ASSET = sql`json_build_object('id', a.id, 'inventory_number', a.inventory_number, 'serial_number', a.serial_number,
  'asset_type', a.asset_type, 'model', a.model, 'os', a.os, 'network', a.network, 'stage', a.stage, 'warehouse', ${WAREHOUSE},
  'template_id', a.template_id, 'assigned_to', a.assigned_to, 'is_storage_device', a.is_storage_device, 'barcode', a.barcode,
  'rfid_tag', a.rfid_tag, 'notes', a.notes, 'updated_at', ${isoSql(sql`a.updated_at`)})`;

export const ASSETS = sql`assets a join warehouses w on w.id = a.warehouse_id`;

/** These assets as the API writes them, by id. */
export const assetsOut = (db: Db, ids: readonly number[]): Promise<unknown[]> =>
  db.values(sql`select ${ASSET} from ${ASSETS} where a.id = any(${[...ids]}::int[]) order by a.id`);

export const assetOut = async (db: Db, id: number): Promise<unknown> => (await assetsOut(db, [id]))[0];

/** The asset, kept from every other change until this request ends: of two loans, or two changes of
 * stage, at the same moment the second sees the first. */
export const lockedAsset = (db: Db, id: number): Promise<Asset> => getLocked<Asset>(db, "assets", id, "Asset");

export async function warehouseName(db: Db, id: number | null): Promise<string> {
  return await db.value<string>(sql`select name from warehouses where id = ${id}`) ?? refuse(400, "Unknown warehouse");
}

const cut = (text: string, most: number) => [...text].slice(0, most).join("");

interface Move {
  from?: string;
  to?: string;
  note?: string;
}

/** Adds the same line to the history of each of these assets. */
export async function recordMovement(db: Db, assets: readonly number[], kind: MovementKind, actor: number, { from = "", to = "", note = "" }: Move): Promise<void> {
  await db.run(sql`insert into asset_movements (asset_id, kind, actor_id, from_value, to_value, note)
    select id, ${kind}::movementkind, ${actor}::int, ${cut(from, 200)}::text, ${cut(to, 200)}::text, ${cut(note, 300)}::text
    from unnest(${[...assets]}::int[]) with ordinality m(id, at) order by at`);
}

export const movementsOf = (asset: number): Sql => sql`
  select json_build_object('id', m.id, 'kind', m.kind, 'actor', ${personSql("u")}, 'from_value', m.from_value,
    'to_value', m.to_value, 'note', m.note, 'at', ${isoSql(sql`m.at`)})
  from asset_movements m left join users u on u.id = m.actor_id where m.asset_id = ${asset} order by m.at desc, m.id desc`;
