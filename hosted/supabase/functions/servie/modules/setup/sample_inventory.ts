// The sample store room: laptops, an encrypted drive that is lent out, a key and a stocktake.
import { sql } from "../../shared/sql.ts";
import type { Sample } from "./sample.ts";

const STAGES = ["ready", "deployed", "imaging", "new", "repair", "deployed"];
const SITE = "Sample office";
const ROOM = "Sample store room";
const LAPTOP = { model: "Laptop 14", os: "Windows 11" };

/** The first of the organisation's own; a sample one only where there is none. */
async function network(s: Sample): Promise<string> {
  const first = await s.db.value<string>(sql`select key from networks order by sort, key limit 1`);
  if (first === undefined) await s.putNamed("networks", { key: "sample", name: "Sample network", colour: "green" });
  return first ?? "sample";
}

export async function addInventory(s: Sample, [robin, alex, , sam]: number[]): Promise<void> {
  const on = await network(s);
  const sort = await s.db.value<number>(sql`select coalesce(max(sort) + 1, 0) from sites`);
  await s.putNamed("sites", { key: "sample-office", name: SITE, sort });
  const [room] = await s.put("warehouses", [{ name: ROOM, building: SITE, room: "1-01" }]);
  const [template] = await s.put("asset_templates", [{ name: "Sample laptop", network: on, asset_type: "laptop", ...LAPTOP }]);
  const holder = (stage: string) => stage === "deployed" ? "Morgan Sample" : "";
  const laptops = await s.put("assets", STAGES.map((stage, at) => {
    const number = `SAMPLE-${String(at + 1).padStart(3, "0")}`;
    return {
      inventory_number: number, serial_number: `SN-${number}`, asset_type: "laptop", ...LAPTOP, network: on, stage,
      warehouse_id: room, template_id: template, assigned_to: holder(stage),
    };
  }));
  const [drive] = await s.put("assets", [{
    inventory_number: "SAMPLE-101", asset_type: "storage", model: "Encrypted drive 1 TB", network: on, stage: "deployed",
    warehouse_id: room, is_storage_device: true, assigned_to: holder("deployed"),
  }]);
  await s.add("asset_movements", [...laptops, drive].map((asset_id, at) =>
    ({ asset_id, kind: "created", actor_id: sam, to_value: STAGES[at] ?? "deployed" })));
  await s.put("storage_loans", [
    { asset_id: drive, borrower: "Jules Sample", issued_by_id: sam, issued_at: s.ago(40), returned_at: s.ago(33), due_back: null },
    { asset_id: drive, borrower: "Morgan Sample", issued_by_id: sam, issued_at: s.ago(3), returned_at: null, due_back: s.day(30) },
  ]);
  const [key] = await s.put("warehouse_keys", [{ warehouse_id: room, site: SITE, label: ROOM, code: "S-1", copies: 2 }]);
  // with no day to be back by: an overdue key is reported
  await s.put("key_issues", [{ key_id: key, holder: "Alex Sample", issued_by_id: robin, issued_at: s.ago(2) }]);
  if (s.on.has("stocktake")) await addStocktake(s, room, alex, laptops);
}

async function addStocktake(s: Sample, room: number, by: number, laptops: number[]): Promise<void> {
  const [year, month] = s.day(-30).split("-").map(Number);
  const [session] = await s.put("stocktake_sessions", [{
    warehouse_id: room, quarter: `${year}-Q${Math.floor((month - 1) / 3) + 1}`, started_by_id: by, started_at: s.ago(30), closed_at: s.ago(29.9),
  }]);
  // one not found
  await s.put("stocktake_records", laptops.slice(0, -1).map((asset_id) => ({ session_id: session, asset_id, sighted_at: s.ago(29.95) })));
}
