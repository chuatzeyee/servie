// What the browser and the function say to each other when a file arrives. Used on both sides, so this file
// imports nothing of the function.
import type { Cell } from "./cells.ts";
import type { Counts } from "./dates.ts";

export interface ColumnIn {
  /** The text of the header cell. */
  name: string;
  /** Whether any ticket has a text in it, or a date when it is read with the day or the month first. */
  filled: boolean;
  day_first: boolean;
  month_first: boolean;
  /** Of every row of the file, tickets or not. */
  dates: Counts | null;
}
export interface SheetIn {
  /** How many rows will be sent if this sheet is asked for. */
  rows: number;
  columns: ColumnIn[];
}
export interface StartIn {
  id: string;
  filename: string;
  system: string | null;
  mapping: string | null;
  date_order: string | null;
  dataset: string | null;
  sheets: SheetIn[];
  /** Rows of a matched file that hold no ticket. */
  skipped: number;
  long_number: string | null;
}
export interface MatchIn {
  system: string;
  columns: { name: string; dates: Counts | null }[];
}
export interface PartIn {
  sheet: number;
  rows: Cell[][];
  /** Every name in the people's columns of the whole file: any ticket's text may hold any of them. */
  names: string[];
}
/** What the function answers to a start: which columns of which sheets to send, in this order. */
export interface Asked {
  id: string;
  part_rows: number;
  /** `people`: the columns with the names that go with every part. */
  sheets: { sheet: number; columns: number[]; people: number[] }[];
}
