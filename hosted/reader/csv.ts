// Text files with separators, read as Python's csv module does in its strict mode: an unclosed quote is
// refused, as it would swallow the rest of the file. Only the search for the separator is not strict.
import { type Limits, Refused } from "./limits.ts";
import type { Row } from "./xlsx.ts";

const NOT_TEXT = "This is not a text file. Export the tickets as CSV or Excel (.xlsx).";
const LETTERS = "Could not read the letters in this file. Save it as CSV UTF-8.";
const NOT_IN_WINDOWS = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);
const HEAD = 100_000;  // characters looked at to find the separator
const TOP = 10;  // rows

function lettersOf(file: Uint8Array): string {
  const wide = file[0] === 0xff && file[1] === 0xfe ? "utf-16le" : file[0] === 0xfe && file[1] === 0xff ? "utf-16be" : null;
  if (!wide && file.includes(0)) throw new Refused(NOT_TEXT);
  let text: string;
  try {
    text = new TextDecoder(wide ?? "utf-8", { fatal: true }).decode(file);
  } catch {
    if (wide || file.some((byte) => NOT_IN_WINDOWS.has(byte))) throw new Refused(LETTERS);
    text = new TextDecoder("windows-1252").decode(file);
  }
  if (text.includes("\0")) throw new Refused(NOT_TEXT);
  return text;
}

/** One cell from `at` on, and where it ends: at a separator, a line's end or the end of the text. */
function readCell(text: string, at: number, separator: string, stops: RegExp, strict: boolean): { cell: string; at: number } {
  const plain = (from: number) => {
    stops.lastIndex = from;
    const end = stops.exec(text)?.index ?? text.length;
    return { cell: text.slice(from, end), at: end };
  };
  if (text[at] !== '"') return plain(at);
  let cell = "", from = at + 1;
  for (;;) {
    const quote = text.indexOf('"', from);
    if (quote < 0) {
      if (strict) throw new Error("unexpected end of data");
      return { cell: cell + text.slice(from), at: text.length };
    }
    cell += text.slice(from, quote);
    const next = text[quote + 1];
    if (next === '"') {
      cell += '"';
      from = quote + 2;
    } else if (next === undefined || next === separator || next === "\n" || next === "\r") {
      return { cell, at: quote + 1 };
    } else if (strict) {
      throw new Error(`'${separator}' expected after '"'`);
    } else {
      const rest = plain(quote + 1);
      return { cell: cell + rest.cell, at: rest.at };
    }
  }
}

function* csvRows(text: string, separator: string, start: number, strict: boolean): Generator<string[]> {
  const stops = new RegExp(`[${separator.replace(/[\\\]^-]/g, "\\$&")}\\r\\n]`, "g");
  let at = start, number = 1;
  while (at < text.length) {
    const row: string[] = [];
    if (text[at] !== "\n" && text[at] !== "\r") {
      for (;;) {
        try {
          const read = readCell(text, at, separator, stops, strict);
          row.push(read.cell);
          at = read.at;
        } catch (problem) {  // of readCell only
          throw new Refused(`Could not read row ${number} of this file: ${(problem as Error).message}. Export it again.`);
        }
        if (text[at] !== separator) break;
        at += 1;
      }
    }
    at += text[at] === "\r" && text[at + 1] === "\n" ? 2 : 1;
    number += 1;
    yield row;
  }
}

/** The one that gives the most of the first rows the same number of columns, then the most columns. */
function separatorOf(text: string): string {
  let best = ",", most = [-1, -1];
  for (const separator of ",;\t|") {
    const widths = new Map<number, number>();
    let seen = 0;
    for (const row of csvRows(text, separator, 0, false)) {
      if (!row.length) continue;
      if (row.length > 1) widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
      if ((seen += 1) === TOP) break;
    }
    const score = [...widths].map(([width, count]) => [count, width]).reduce((a, b) => b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? b : a, [0, 0]);
    if (score[0] > most[0] || (score[0] === most[0] && score[1] > most[1])) [best, most] = [separator, score];
  }
  return best;
}

export function openCsv(file: Uint8Array, _limits: Limits): Generator<Row> {
  const text = lettersOf(file);
  const named = /^sep=([^\n])\r?\n/u.exec(text);  // Excel's own way to say it
  const separator = named?.[1] ?? separatorOf(text.slice(0, HEAD));
  if (separator === '"' || separator === "\r" || separator.length > 1) throw new Refused("Could not read this file as CSV: bad delimiter value");
  return csvRows(text, separator, named?.[0].length ?? 0, true);
}
