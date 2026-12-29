// Which of a file's columns holds which field (backend/app/ticket_import.py and ticket_presets.py): the
// match proposed, the one sent back checked against the file, and remembered for the next file.
import values from "../../contract/tickets.json" with { type: "json" };
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { byText } from "../../shared/python.ts";
import { sql } from "../../shared/sql.ts";
import { cut, strip } from "./cells.ts";
import { type Counts, type Order, ORDERS, settle } from "./dates.ts";
import type { MatchIn } from "./wire.ts";

export const FIELDS: readonly string[] = values.fields;
export const DATE_FIELDS = ["opened", "resolved_at", "closed_at"];
export const DATASETS = ["interaction", "incident"];
const MAX_HEADER = 200;
const REQUIRED = { number: "the ticket number", description: "the description" };
type Names = Record<string, string[] | undefined>;
type System = { name: string; logo: string | null; aliases: Names };
const SYSTEMS = values.systems as unknown as Record<string, System>;
const COMMON = values.common_names as Names;

/** What was sent, as it can be repeated: it need not be text that can be sent back. */
const said = (text: string, most: number) => cut(text, most).replace(/\p{Cs}/gu, "?");

export const systems = () => Object.entries(SYSTEMS).map(([key, { name, logo }]) => ({ key, name, logo }));

export function knownSystem(system: string): string {
  return Object.hasOwn(SYSTEMS, system) ? system : refuse(422, `Unknown system: ${said(system, 80)}`);
}

const plain = (name: string) => strip(name.replace(/[\s_-]+/g, " ")).toLowerCase();

/** The proposed column for each field: the system's own names first, then the common ones. A column is
 * proposed once. */
export function matchHeaders(system: string, headers: readonly string[]): Record<string, string> {
  const free = new Map([...headers].reverse().map((header) => [plain(header), header]));  // the first of two alike stays
  const found: Record<string, string> = {};
  for (const names of [SYSTEMS[system].aliases, COMMON]) {
    for (const field of FIELDS) {
      const hit = (names[field] ?? []).map(plain).find((name) => free.has(name));
      if (field in found || hit === undefined) continue;
      found[field] = free.get(hit)!;
      free.delete(hit);
    }
  }
  return found;
}

/** The same for the same columns in any order, and the same as the self-hosted server's. */
async function headerHash(headers: readonly string[]): Promise<string> {
  const list = [...headers].sort(byText).map((header) => JSON.stringify(header)).join(", ");
  const ascii = `[${list}]`.replace(/[\x7f-\uffff]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ascii));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface Remembered {
  mapping: string;
  date_order: string;
  dataset: string;
}

/** What the browser shows before an import, but for the file's own part of it. Saves nothing. */
export async function propose(db: Db, { system, columns }: MatchIn) {
  knownSystem(system);
  const headers = columns.map((column) => column.name);
  const kept = await db.one<Remembered>(sql`select mapping, date_order, dataset from import_mappings
    where system = ${system} and header_hash = ${await headerHash(headers)}`);
  const matches = kept
    ? Object.fromEntries(Object.entries(JSON.parse(kept.mapping) as Record<string, string>).filter(([f, h]) => FIELDS.includes(f) && headers.includes(h)))
    : matchHeaders(system, headers);
  const used = new Set(DATE_FIELDS.map((field) => matches[field]));
  const walkUps = headers.some((header) => header.toLowerCase() === "opened for");
  return {
    matches,
    date_order: settle(columns.flatMap(({ name, dates }) => dates && used.has(name) ? [dates] : [])),
    dataset: kept ? kept.dataset : walkUps ? "interaction" : "incident",
    remembered: kept !== undefined,
    remembered_order: kept && kept.date_order !== "iso" ? kept.date_order : null,
  };
}

export function readMapping(text: string | null, headers: readonly string[]): Record<string, string> {
  let found: unknown;
  try {
    found = JSON.parse(text ?? "");
  } catch {  // too deep for the reader is a RangeError
    refuse(422, "mapping is not valid JSON");
  }
  if (typeof found !== "object" || found === null || Array.isArray(found) || !Object.values(found).every((header) => typeof header === "string")) {
    refuse(422, "mapping must name one column for each field");
  }
  const mapping = found as Record<string, string>;
  for (const [field, header] of Object.entries(mapping)) {
    if (!FIELDS.includes(field)) refuse(422, `Unknown field in the mapping: ${said(field, 80)}`);
    if (!headers.includes(header)) refuse(422, `This file has no column named ${said(header, MAX_HEADER)}`);
  }
  for (const [field, words] of Object.entries(REQUIRED)) {
    if (!(field in mapping)) refuse(422, `Choose the column for ${words} (${field})`);
  }
  return mapping;
}

export function knownOrder(sent: string | null): void {
  if (sent !== null && !(ORDERS as readonly string[]).includes(sent)) refuse(422, `Unknown date_order: ${said(sent, 80)}`);
}

export function knownDataset(sent: string | null): void {
  if (sent !== null && !DATASETS.includes(sent)) refuse(422, `Unknown dataset: ${said(sent, 80)}`);
}

/** The order to read the dates in: what every row of the file bears out, else what was answered. */
export function orderOf(counts: readonly Counts[], sent: string | null): Order {
  const settled = settle(counts);
  if (settled === "ambiguous") {
    if (sent === "dmy" || sent === "mdy") return sent;
    const [day, month] = (["day_first", "month_first"] as const).map((kind) => counts.reduce((n, c) => n + c[kind], 0));
    if (day && month) {
      refuse(422, `In this file ${day.toLocaleString("en-US")} ${day === 1 ? "date is" : "dates are"} day first and ${month.toLocaleString("en-US")} ` +
        `${month === 1 ? "is" : "are"} month first. Choose one (date_order): the others are left empty.`);
    }
    refuse(422, "The dates in this file can be read two ways. Choose day first or month first (date_order).");
  }
  if (settled !== "iso" && sent !== null && sent !== settled) {
    refuse(422, `The dates in this file are ${settled === "dmy" ? "day first" : "month first"} (date_order ${settled})`);
  }
  return settled;
}

export interface Match {
  headers: string[];
  mapping: Record<string, string>;
  order: Order;
}

export async function remember(db: Db, system: string, dataset: string, match: Match): Promise<void> {
  await db.run(sql`
    insert into import_mappings (system, header_hash, mapping, date_order, dataset)
    values (${system}, ${await headerHash(match.headers)}, ${JSON.stringify(match.mapping)}, ${match.order}, ${dataset})
    on conflict (org_id, system, header_hash) do update
    set mapping = excluded.mapping, date_order = excluded.date_order, dataset = excluded.dataset, updated_at = clock_timestamp()`);
}
