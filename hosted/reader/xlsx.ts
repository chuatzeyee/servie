// The sheets of a workbook and their rows, as openpyxl gives them to backend/app/sheet_reader.py: values
// and not formulas, every sheet that is a table, and nothing of what follows the rows.
import { type Cell } from "../supabase/functions/servie/modules/ticket_import/cells.ts";
import { isoDate, number, serialDate, type Styles, stylesOf } from "./excel_values.ts";
import { Broken, type Limits, Refused, TOO_BIG } from "./limits.ts";
import { CLOSE, END, OPEN, Tags, TEXT } from "./xml.ts";
import { openZip, texts, type Zip } from "./zip.ts";

export type Row = readonly (Cell | undefined)[];
export interface Sheet {
  title: string;
  rows(): Generator<Row>;
}
interface Book {
  zip: Zip;
  texts: string[];
  styles: Styles;
  mac: boolean;
}

const WORKBOOK = /^application\/vnd\.(openxmlformats-officedocument\.spreadsheetml\.(sheet|template)|ms-excel\.(sheet|template)\.macroEnabled)\.main\+xml$/;
const SHARED = "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml";
const MOST_CELLS = 20_000;  // of a row; a sheet has 16,384 columns

const tagsOf = (zip: Zip, name: string) => new Tags(texts(zip.pieces(name)));

/** Each tag of a small part with the attributes asked for. */
function* listed(zip: Zip, name: string): Generator<{ tags: Tags; parents: string[] }> {
  const tags = tagsOf(zip, name), parents: string[] = [];
  for (let kind = tags.next(); kind !== END; kind = tags.next()) {
    if (kind === OPEN) {
      yield { tags, parents };
      parents.push(tags.name);
    } else if (kind === CLOSE) parents.pop();
  }
}

/** A path beside `from`, without its dots. */
function resolve(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = from.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

function readContents(zip: Zip): { workbook: string; shared?: string } {
  let workbook: string | undefined, shared: string | undefined, standard = false;
  for (const { tags } of listed(zip, "[Content_Types].xml")) {
    const type = tags.attribute("ContentType") ?? "";
    const part = tags.attribute("PartName")?.slice(1);
    if (tags.name === "Override" && type === SHARED) shared ??= part;
    if (!WORKBOOK.test(type)) continue;
    if (tags.name === "Override") workbook ??= part;
    else standard = true;
  }
  workbook ??= standard ? "xl/workbook.xml" : undefined;
  if (workbook === undefined) throw new Broken("no workbook");
  return { workbook, shared };
}

/** Each shared text: its own, or those of its parts, without the reading aids of Japanese. */
function readShared(zip: Zip, name: string, limits: Limits): string[] {
  const tags = tagsOf(zip, name), found: string[] = [];
  let room = limits.shared;
  for (let kind = tags.next(); kind !== END; kind = tags.next()) {
    if (kind !== OPEN || tags.name !== "si") continue;
    const text = richText(tags).replaceAll("x005F_", "");
    room -= text.length + 16;
    if (room < 0) throw new Refused(TOO_BIG);
    found.push(text);
  }
  return found;
}

/** The text of the `si` or `is` that was opened last. */
function richText(tags: Tags): string {
  const depth = tags.depth;
  let text = "";
  while (tags.depth >= depth) {
    const kind = tags.next();
    if (kind !== OPEN) continue;
    if (tags.name === "t") text += tags.own();
    else if (tags.name === "rPh") tags.skip();
  }
  return text;
}

function readStyles(zip: Zip): Styles {
  const formats = new Map<number, string>(), used: number[] = [];
  if (zip.has("xl/styles.xml")) {
    for (const { tags, parents } of listed(zip, "xl/styles.xml")) {
      if (tags.name === "numFmt" && parents.at(-1) === "numFmts") formats.set(Number(tags.attribute("numFmtId")), tags.attribute("formatCode") ?? "");
      if (tags.name === "xf" && parents.at(-1) === "cellXfs") used.push(Number(tags.attribute("numFmtId") ?? 0));
    }
  }
  return stylesOf(used, formats);
}

export function openWorkbook(file: Uint8Array, limits: Limits): Sheet[] {
  const zip = openZip(file, limits);
  const { workbook, shared } = readContents(zip);
  const links = new Map<string, { path: string; type: string }>();
  const folder = workbook.split("/").slice(0, -1);
  for (const { tags } of listed(zip, [...folder, "_rels", `${workbook.split("/").at(-1)}.rels`].join("/"))) {
    if (tags.name !== "Relationship" || tags.attribute("TargetMode") === "External") continue;
    links.set(tags.attribute("Id") ?? "", { path: resolve(workbook, tags.attribute("Target") ?? ""), type: tags.attribute("Type") ?? "" });
  }
  const sheets: { title: string; path: string }[] = [];
  let mac = false;
  for (const { tags, parents } of listed(zip, workbook)) {
    if (tags.name === "workbookPr") mac = ["1", "true"].includes(tags.attribute("date1904") ?? "");
    if (tags.name !== "sheet" || parents.at(-1) !== "sheets") continue;
    const link = links.get(tags.attribute("id") ?? "");
    if (link && zip.has(link.path) && !link.type.includes("chartsheet")) sheets.push({ title: tags.attribute("name") ?? "", path: link.path });
  }
  const book: Book = { zip, mac, styles: readStyles(zip), texts: shared === undefined ? [] : readShared(zip, shared, limits) };
  return sheets.map(({ title, path }) => ({ title, rows: () => rowsOf(book, path) }));
}

const columns = new Map<string, number>();

/** The column of a cell such as AB12, from 1. */
function columnOf(place: string): number {
  const letters = place.replace(/\d+$/, "").toUpperCase();
  let column = columns.get(letters);
  if (column === undefined) {
    if (!/^\$?[A-Z]{1,3}\$?$/.test(letters) || letters === place) throw new Broken("place");
    column = [...letters.replaceAll("$", "")].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
    columns.set(letters, column);
  }
  return column;
}

/** Every row up to the last, with an empty one for each that the sheet leaves out. The size that a sheet
 * states is not asked for, as some exports state a false one. */
function* rowsOf(book: Book, path: string): Generator<Row> {
  const pieces = book.zip.pieces(path);
  const tags = new Tags(texts(pieces));
  let due = 1, at = 0;
  for (let kind = tags.next(); kind !== END; kind = tags.next()) {
    if (kind === CLOSE && tags.name === "sheetData") {
      while (!pieces.next().done);  // not looked at, but only at its end does a part show whether it is whole
      return;
    }
    if (kind !== OPEN || tags.name !== "row") continue;
    const said = tags.attribute("r");
    at = said ? Math.trunc(Number(said)) : at + 1;
    if (!Number.isFinite(at)) throw new Broken("row");
    const row = readRow(book, tags);
    for (; due < at; due += 1) yield [];
    if (at >= due) {
      due = at + 1;
      yield row;
    }
  }
}

function readRow(book: Book, tags: Tags): Row {
  const depth = tags.depth, places: number[] = [], cells: Cell[] = [];
  let column = 0;
  while (tags.depth >= depth) {
    if (tags.next() !== OPEN) continue;
    if (tags.name !== "c") {
      tags.skip();
      continue;
    }
    const place = tags.attribute("r");
    column = place ? columnOf(place) : column + 1;
    places.push(column);
    cells.push(readCell(book, tags));
    if (cells.length > MOST_CELLS) throw new Broken("cells");
  }
  const row: Cell[] = new Array(column).fill(null);
  places.forEach((at, i) => {
    if (at <= column) row[at - 1] = cells[i];
  });
  return row;
}

function readCell(book: Book, tags: Tags): Cell {
  const type = tags.attribute("t") ?? "n", style = Number(tags.attribute("s") ?? 0), depth = tags.depth;
  let value: string | undefined, inline: string | undefined;
  while (tags.depth >= depth) {
    const kind = tags.next();
    if (kind === TEXT || kind === CLOSE) continue;
    if (kind === END) break;
    if (tags.name === "v" && value === undefined) value = tags.own();
    else if (tags.name === "is" && inline === undefined) inline = richText(tags);
    else tags.skip();
  }
  if (type === "inlineStr") return inline ?? null;
  if (!value) return null;
  switch (type) {
    case "n": {
      const read = number(value);
      return book.styles.dates.has(style) ? serialDate(read.value, book.mac, book.styles.durations.has(style)) : read.cell;
    }
    case "s": {
      const text = book.texts[Number(value)];
      if (text === undefined) throw new Broken("shared text");
      return text;
    }
    case "b":
      return Number(value) !== 0;
    case "d":
      return isoDate(value);
    default:
      return value;
  }
}
