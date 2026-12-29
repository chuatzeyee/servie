// The cells of a spreadsheet as the browser sends them (hosted/reader), and as the self-hosted server's
// Python writes them out as text. Used on both sides: this file imports nothing.

/** A text, an empty cell, true or false, a number, or a moment or a day. The last two are kept as Python's
 * str() writes them, so that 40123.0 and 12345678901234567890 stay what they are. */
export type Cell = null | string | boolean | { n: string } | { t: string };

export function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "string") return cell;
  if (typeof cell === "boolean") return cell ? "True" : "False";
  return "n" in cell ? cell.n : cell.t;
}

export const isCell = (value: unknown): value is Cell =>
  value === null || typeof value === "string" || typeof value === "boolean" ||
  (typeof value === "object" && !Array.isArray(value) && (typeof (value as { n: unknown }).n === "string" || typeof (value as { t: unknown }).t === "string"));

// What Python takes for white space: str.strip(), str.split() and str.isspace()
export const SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const BETWEEN = new RegExp(`[${SPACE}]+`);

const ONE = new RegExp(`[${SPACE}]`);
const isSpace = (letter: string) => letter <= " " || letter >= "\x85" ? ONE.test(letter) : false;
/** str.strip(). A loop: a pattern that ends in + and $ takes the square of a long run of spaces. */
export function strip(text: string): string {
  let from = 0, to = text.length;
  while (from < to && isSpace(text[from])) from += 1;
  while (to > from && isSpace(text[to - 1])) to -= 1;
  return from || to < text.length ? text.slice(from, to) : text;
}
/** str.split() */
export const words = (text: string): string[] => text.split(BETWEEN).filter(Boolean);

/** text[:most], which counts characters and not the halves of an emoji. */
export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  return /[\ud800-\udbff]/.test(text.slice(0, most)) ? [...text.slice(0, most * 2)].slice(0, most).join("") : text.slice(0, most);
}

export const isBlank = (cell: Cell | undefined): boolean =>
  cell === null || cell === undefined || (typeof cell === "string" && strip(cell) === "");
export const filled = (row: readonly (Cell | undefined)[]): number => row.reduce<number>((n, cell) => n + (isBlank(cell) ? 0 : 1), 0);
