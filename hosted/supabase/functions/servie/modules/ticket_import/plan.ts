// The start of an import: what the file is, from its headers and from what the browser counted in it, and
// which of its columns to send. backend/app/routes/tickets.py (_read_export, _prepare) and
// backend/app/ticket_import.py (match_file) decide the same with the whole file at hand.
import values from "../../contract/tickets.json" with { type: "json" };
import { refuse } from "../../shared/errors.ts";
import { cut, strip } from "./cells.ts";
import type { Order } from "./dates.ts";
import type { ColumnIn, SheetIn, StartIn } from "./wire.ts";
import { DATE_FIELDS, knownDataset, knownOrder, knownSystem, type Match, orderOf, readMapping } from "./match.ts";
import { surveyColumns } from "./surveys.ts";

export const TEXT_FIELDS = Object.keys(values.text_limits);
/** What a ticket carries over from its earlier upload when a file says nothing of it. */
const CARRIED = [...TEXT_FIELDS, ...DATE_FIELDS].filter((field) => field !== "number");
const MAX_NUMBER = 40, MAX_FILENAME = 255;

export interface PlannedSheet {
  sheet: number;
  /** Which field each cell of a sent row is, and the column it comes from. */
  fields: string[];
  columns: number[];
  /** Fields that the sheet lacks or leaves empty in every ticket. */
  missing: string[];
}
export interface Plan {
  kind: "tickets" | "survey";
  filename: string;
  system: string;
  dataset: string;
  /** How dates are read; null for ServiceNow's own forms only. */
  order: Order | null;
  sheets: PlannedSheet[];
  ignored: string[];
  /** Of a file that came with a match. */
  match: Match | null;
  skipped: number;
  rows: number;
}

const matched = (sent: StartIn) => [sent.system, sent.mapping, sent.date_order, sent.dataset].some((value) => value !== null);

export const planOf = (sent: StartIn): Plan => matched(sent) ? planMatched(sent) : planAsSent(sent);

function planned(sheet: number, columns: Map<string, number>, given: readonly ColumnIn[], order: Order | null): PlannedSheet {
  const says = (field: string): boolean => {
    const column = given[columns.get(field) ?? -1];
    if (!column) return false;
    if (!DATE_FIELDS.includes(field)) return column.filled;
    return order === "mdy" ? column.month_first : column.day_first;
  };
  return { sheet, fields: [...columns.keys()], columns: [...columns.values()], missing: CARRIED.filter((field) => !says(field)) };
}

/** A file whose match was confirmed: nothing of it is trusted that the headers and counts do not bear out. */
function planMatched(sent: StartIn): Plan {
  const system = knownSystem(sent.system || "other");
  knownOrder(sent.date_order);
  knownDataset(sent.dataset);
  const [table] = sent.sheets;
  if (sent.sheets.length !== 1) refuse(422, "A file with a match is one table");
  const headers = table.columns.map((column) => column.name);
  const mapping = readMapping(sent.mapping, headers);
  if (sent.long_number !== null) {
    refuse(422, `The column for the ticket number holds text longer than ${MAX_NUMBER} characters: ${cut(sent.long_number, MAX_NUMBER)}`);
  }
  if (!table.rows) refuse(422, "No row in this file has a ticket number. Check which column holds it");
  const columns = new Map(Object.entries(mapping).map(([field, header]) => [field, headers.indexOf(header)]));
  const dates = [...new Set(DATE_FIELDS.flatMap((field) => columns.get(field) ?? []))].flatMap((at) => table.columns[at].dates ?? []);
  const order = orderOf(dates, sent.date_order);
  const used = new Set(Object.values(mapping));
  return {
    kind: "tickets", system, order, dataset: sent.dataset ?? "incident", filename: cut(sent.filename, MAX_FILENAME),
    sheets: [planned(0, columns, table.columns, order)],
    ignored: headers.filter((header) => !used.has(header)), match: { headers, mapping, order }, skipped: sent.skipped, rows: table.rows,
  };
}

function known(columns: readonly ColumnIn[]): { columns: Map<string, number>; ignored: string[]; walkUps: boolean } {
  const names = columns.map((column) => strip(column.name)), index = new Map<string, number>();
  names.forEach((name, i) => {
    if (!index.has(name.toLowerCase())) index.set(name.toLowerCase(), i);
  });
  const found = new Map<string, number>();
  for (const [field, aliases] of Object.entries(values.header_aliases)) {
    const alias = aliases.find((name) => index.has(name));
    if (alias !== undefined) found.set(field, index.get(alias)!);
  }
  const used = new Set(found.values());
  return { columns: found, ignored: names.filter((name, i) => name && !used.has(i)), walkUps: index.has("opened for") };
}

/** A file without a match: ServiceNow's, with tickets in any of its sheets, or a survey's answers. */
function planAsSent(sent: StartIn): Plan {
  if (!sent.sheets.length) refuse(400, "This spreadsheet is empty. Export your tickets again");
  const common = { filename: cut(sent.filename, MAX_FILENAME), system: "servicenow", order: null, match: null, skipped: 0 };
  for (const [sheet, { columns, rows }] of sent.sheets.entries()) {
    const survey = surveyColumns(columns.map((column) => column.name));
    if (!survey) continue;
    const planned = { sheet, fields: Object.keys(survey), columns: Object.values(survey), missing: [] };
    return { ...common, kind: "survey", dataset: "survey", sheets: [planned], ignored: [], rows };
  }
  const read = sent.sheets.map((given: SheetIn, sheet) => ({ sheet, given, ...known(given.columns) }))
    .filter(({ columns }) => columns.has("number") && columns.has("description"));
  if (!read.length) refuse(400, "This file needs the column Number, and Description or Short description. Export it again with both");
  return {
    ...common, kind: "tickets", dataset: read.some(({ walkUps }) => walkUps) ? "interaction" : "incident",
    sheets: read.map(({ sheet, given, columns }) => planned(sheet, columns, given.columns, null)),
    ignored: [...new Set(read.flatMap(({ ignored }) => ignored))],
    rows: read.reduce((n, { given }) => n + given.rows, 0),
  };
}
