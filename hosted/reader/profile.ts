// A whole file gone through once: its tables with their rows, and for each column what the function has to
// know before it can say which columns to send. Rows are held until they are sent.
import { type Cell, cellText, cut, filled, isBlank, strip } from "../supabase/functions/servie/modules/ticket_import/cells.ts";
import { type Counts, kindOf, noCounts, parseStamp, readDate } from "../supabase/functions/servie/modules/ticket_import/dates.ts";
import type { ColumnIn, StartIn } from "../supabase/functions/servie/modules/ticket_import/wire.ts";
import { type Limits, LIMITS, Refused, TOO_LARGE, TOO_MUCH_TEXT, WIDE_ROW } from "./limits.ts";
import { type Kind, read } from "./read.ts";

export interface Table {
  headers: Cell[];
  others: string[];
  rows: Cell[][];
}

const sizeOf = (cell: Cell): number => cell === null || typeof cell === "boolean" ? 4 : cellText(cell).length + 8;

/** Every table of a file, within the limits. */
export function tablesOf(file: Uint8Array, kind: Kind, limits: Limits = LIMITS): Table[] {
  if (file.length > limits.file) throw new Refused(TOO_LARGE, 413);
  const tables: Table[] = [];
  let room = limits.held;
  for (const line of read(file, kind, limits)) {
    if (line.kind === "H") {
      tables.push({ headers: line.cells, others: line.others, rows: [] });
      continue;
    }
    const size = line.cells.reduce((sum, cell) => sum + sizeOf(cell), 0);
    if (size > limits.row) throw new Refused(WIDE_ROW);
    room -= size;
    if (room < 0) throw new Refused(TOO_MUCH_TEXT);
    tables.at(-1)!.rows.push(line.cells);
  }
  return tables;
}

/** The dates in each column, of every row; null for a column with nothing in it. */
export function countDates(table: Table): (Counts | null)[] {
  return table.headers.map((_, i) => {
    let counts: Counts | null = null;
    for (const row of table.rows) if (!isBlank(row[i])) (counts ??= noCounts())[kindOf(row[i])] += 1;
    return counts;
  });
}

const SHOWN_ROWS = 5, SHOWN_TEXT = 200;
export const sampleOf = (table: Table): string[][] => table.rows.slice(0, SHOWN_ROWS).map((row) => row.map((cell) => cut(cellText(cell), SHOWN_TEXT)));

type File = Pick<StartIn, "sheets" | "skipped" | "long_number">;
const MAX_NUMBER = 40;

/** What the start of an import says of a file with a match: only the rows with a ticket number count, and
 * only those are left in the table. */
export function describeMatched(table: Table, number: number): File {
  const dates = countDates(table), all = table.rows.length;
  let long: string | null = null;
  // a note under the table fills one cell
  table.rows = table.rows.filter((row) => {
    const text = number < 0 ? "" : strip(cellText(row[number]));
    if (!text || filled(row) < 2) return false;
    if (cut(text, MAX_NUMBER) !== text) long ??= cut(text, MAX_NUMBER + 1);
    return true;
  });
  const columns = table.headers.map((header, i): ColumnIn => {
    const read = dates[i] && dates[i].unreadable < all ? table.rows.map((row) => readDate(row[i])) : [];
    return {
      name: cellText(header), filled: table.rows.some((row) => !isBlank(row[i])), dates: dates[i],
      day_first: read.some(([day]) => day !== null), month_first: read.some(([, month]) => month !== null),
    };
  });
  return { sheets: [{ rows: table.rows.length, columns }], skipped: all - table.rows.length, long_number: long };
}

/** The same of a file without a match: every row of every sheet, and dates in ServiceNow's own forms. */
export function describeAsSent(tables: readonly Table[]): File {
  const sheets = tables.map(({ headers, rows }) => ({
    rows: rows.length,
    columns: headers.map((header, i): ColumnIn => ({
      name: cut(cellText(header), 32_767), filled: rows.some((row) => !isBlank(row[i])), dates: null, month_first: false,
      day_first: rows.some((row) => parseStamp(row[i] ?? null) !== null),
    })),
  }));
  return { sheets, skipped: 0, long_number: null };
}
