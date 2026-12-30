// What a file may cost to read, and the refusals. The figures are those of backend/app/sheets.py, or
// lower where a browser has less room than a server's process of its own.

const MB = 1024 * 1024;

export interface Limits {
  file: number;
  /** What the parts of a workbook may come to, both as it says and as they really unpack. */
  unpacked: number;
  /** Characters of the table of shared texts, which is held whole. */
  shared: number;
  /** Rows, blank ones too: a sheet has 1,048,576. */
  scanned: number;
  rows: number;
  columns: number;
  /** Characters, as in Excel; the rest is cut. */
  cell: number;
  /** Characters of one row as it is sent. */
  row: number;
  /** Characters held until they are sent. */
  held: number;
}

export const LIMITS: Limits = {
  file: 30 * MB,
  unpacked: 1024 * MB,
  shared: 100 * MB,
  scanned: 1_100_000,
  rows: 300_000,
  columns: 500,
  cell: 32_767,
  row: 1 * MB,
  held: 128 * MB,
};

export const TOO_BIG = "This file takes too much memory to read. Export a shorter period or fewer columns.";
export const TOO_MUCH_TEXT = "This file holds too much text. Export a shorter period or fewer columns.";
export const WIDE_ROW = "One row of this file holds too much text. Export fewer columns.";
export const TOO_LARGE = "This file is over 30 MB. Export a shorter period and try again";

/** The file is refused. The words are for the person who chose it, and the status is the one that the
 * self-hosted server answers with. */
export class Refused extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** A part of the file is not what it should be; the reader turns it into "Could not read this file". */
export class Broken extends Error {}
