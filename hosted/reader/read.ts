// A spreadsheet as lines: "H" the headers of a table, "R" a row. The same lines as those of
// backend/app/sheet_reader.py, which hosted/tests/test_reader.py compares on many files.
import { type Cell, cellText, cut, filled, isBlank, words } from "../supabase/functions/servie/modules/ticket_import/cells.ts";
import { openCsv } from "./csv.ts";
import { whole } from "./excel_values.ts";
import { Broken, type Limits, LIMITS, Refused, TOO_BIG } from "./limits.ts";
import { openWorkbook, type Row, type Sheet } from "./xlsx.ts";

export type Kind = "raw" | "xlsx" | "csv";
export type Header = { kind: "H"; cells: Cell[]; others: string[] };
export type Line = Header | { kind: "R"; cells: Cell[] };
type Numbered = [number, Cell[]];
interface Spent {
  scanned: number;
  rows: number;
}

const MAX_HEADER = 200;
const HEADER_ROWS = 10;  // a title may stand above the headers
// deno-lint-ignore no-control-regex
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;

/** Blank rows cost time too. `spent` counts over all sheets. */
function* scanned(rows: Iterable<Row>, spent: Spent, limits: Limits): Generator<Row> {
  for (const row of rows) {
    spent.scanned += 1;
    if (spent.scanned > limits.scanned) throw new Refused("This file has too many rows. Export a shorter period.");
    yield row;
  }
}

function oneMore(spent: Spent, limits: Limits): void {
  spent.rows += 1;
  if (spent.rows > limits.rows) {
    throw new Refused(`This file has more than ${limits.rows.toLocaleString("en-US")} rows. Export a shorter period.`);
  }
}

function toLast(row: Row): Cell[] {
  let end = row.length;
  while (end && row[end - 1] === null) end -= 1;
  return row.slice(0, end) as Cell[];
}

/** Every sheet as it is: its first row, unless that is blank, and each row under it that is not. */
function* readRaw(sheets: Sheet[], limits: Limits): Generator<Line> {
  const spent = { scanned: 0, rows: 0 };
  for (const sheet of sheets) {
    const rows = scanned(sheet.rows(), spent, limits);
    const first = rows.next();
    const header = first.done ? [] : toLast(first.value);
    if (!header.length) continue;
    yield { kind: "H", cells: header, others: [] };
    for (const row of rows) {
      const cells = toLast(row);
      if (!cells.length) continue;
      oneMore(spent, limits);
      yield { kind: "R", cells };
    }
  }
}

function tidy(cell: Cell | undefined, longest: number): Cell {
  if (cell === undefined || cell === null) return null;
  if (typeof cell === "string") return cut(cell, longest).replace(CONTROL, "");
  // a day alone is the moment it begins
  return typeof cell === "object" && "t" in cell && cell.t.length === 10 ? { t: `${cell.t} 00:00:00` } : whole(cell);
}

/** Each filled row with its number in the sheet. */
function* numbered(rows: Iterable<Row>, limits: Limits): Generator<Numbered> {
  let at = 0;
  for (const row of rows) {
    at += 1;
    if (row.length > limits.columns && filled(row.slice(limits.columns))) {
      throw new Refused(`This file has more than ${limits.columns} columns. Export fewer.`);
    }
    if (filled(row)) yield [at, Array.from(row.slice(0, limits.columns), (cell) => tidy(cell, limits.cell))];
  }
}

/** The header row and the rows under it. A title above the headers fills fewer cells. */
function split(rows: Iterable<Row>, limits: Limits): { names: string[]; rows: Generator<Numbered> } | null {
  const source = numbered(rows, limits), top: Numbered[] = [];
  while (top.length < HEADER_ROWS) {
    const next = source.next();
    if (next.done) break;
    top.push(next.value);
  }
  if (!top.length) return null;
  const widest = Math.max(...top.map(([, row]) => filled(row)));
  const first = top.findIndex(([, row]) => filled(row) * 2 >= widest);
  const names = top[first][1].map((cell) => cut(words(cellText(cell)).join(" "), MAX_HEADER));
  return { names, rows: joined([top.slice(first + 1), source]) };
}

function* joined<T>(parts: Iterable<Iterable<T>>): Generator<T> {
  for (const part of parts) yield* part;
}

/** Each name once, with its column; of two with one name, the first. */
function* table(names: string[], rows: Iterable<Numbered>, spent: Spent, limits: Limits, others: string[]): Generator<Line> {
  const index = new Map<string, number>();
  names.forEach((name, i) => {
    if (name && !index.has(name)) index.set(name, i);
  });
  if (!index.size) throw new Refused("This file is empty");
  yield { kind: "H", cells: [...index.keys()], others };
  const places = [...index.values()];
  for (const [, row] of rows) {
    const cells = places.map((i) => row[i] ?? null);
    if (cells.every(isBlank)) continue;
    oneMore(spent, limits);
    yield { kind: "R", cells };
  }
}

/** The sheets that have the first one's headers, as one table. */
function* readXlsx(sheets: Sheet[], limits: Limits): Generator<Line> {
  const spent = { scanned: 0, rows: 0 };
  const found = sheets.flatMap((sheet) => {
    const parts = split(scanned(sheet.rows(), spent, limits), limits);
    return parts ? [{ title: sheet.title, ...parts }] : [];
  });
  if (!found.length) throw new Refused("This file is empty");
  const names = found[0].names, key = JSON.stringify(names);
  const [same, others] = [true, false].map((alike) => found.filter((part) => (JSON.stringify(part.names) === key) === alike));
  yield* table(names, joined(same.map((part) => part.rows)), spent, limits, others.map((part) => part.title));
}

/** A row with more cells than headers has a separator loose in its text: its cells would land in the
 * wrong columns. */
function* sameWidth(rows: Iterable<Numbered>, width: number): Generator<Numbered> {
  for (const [at, row] of rows) {
    if (filled(row.slice(width))) {
      throw new Refused(`Row ${at} of this file has more cells than the header row. Export it again, with text in quotes.`);
    }
    yield [at, row];
  }
}

function* readCsv(file: Uint8Array, limits: Limits): Generator<Line> {
  const spent = { scanned: 0, rows: 0 };
  const parts = split(scanned(openCsv(file, limits), spent, limits), limits);
  if (!parts) throw new Refused("This file is empty");
  yield* table(parts.names, sameWidth(parts.rows, parts.names.length), spent, limits, []);
}

/** The lines of a file. Throws Refused, whose words are for the person who chose the file. */
export function* read(file: Uint8Array, kind: Kind, limits: Limits = LIMITS): Generator<Line> {
  try {
    if (kind === "csv") yield* readCsv(file, limits);
    else yield* (kind === "raw" ? readRaw : readXlsx)(openWorkbook(file, limits), limits);
  } catch (problem) {
    if (problem instanceof Refused) throw problem;
    // the engine's own word for a text or a list that has grown too long
    if (problem instanceof RangeError) throw new Refused(TOO_BIG);
    if (problem instanceof Broken) throw new Refused(`Could not read this file as ${kind === "csv" ? "csv" : "xlsx"}`);
    throw problem;
  }
}
