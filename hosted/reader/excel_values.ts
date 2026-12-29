// Numbers and dates of a workbook as openpyxl gives them and Python writes them as text: which number
// formats mean a date, what a serial number means, and how a float is spelled.
import type { Cell } from "../supabase/functions/servie/modules/ticket_import/cells.ts";
import { Broken } from "./limits.ts";

export interface Styles {
  dates: Set<number>;
  durations: Set<number>;
}

const BUILT_IN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const BUILT_IN_DURATION = 46;
// anything in quotes, and in square brackets except hours, minutes and seconds
const NO_FORMAT = /".*?"|\[(?!hh?\]|mm?\]|ss?\])[^\]]*\]/g;
const DURATION = /\[hh?\]|\[mm?\]|\[ss?\]/i;

/** Which cell styles show a date, and which of those a length of time. `formats` are the workbook's own. */
export function stylesOf(used: readonly number[], formats: ReadonlyMap<number, string>): Styles {
  const dates = new Set<number>(), durations = new Set<number>();
  used.forEach((id, style) => {
    const code = formats.get(id)?.split(";")[0];
    if (code === undefined ? BUILT_IN_DATES.has(id) : /(?<![_\\])[dmhys]/i.test(code.replace(NO_FORMAT, ""))) dates.add(style);
    if (code === undefined ? id === BUILT_IN_DURATION : DURATION.test(code)) durations.add(style);
  });
  return { dates, durations };
}

const INTEGER = /^\s*[+-]?\d+(_\d+)*\s*$/, FLOAT = /^\s*[+-]?(\d[\d_]*\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/;

/** repr() of a float. */
export function floatText(value: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? "nan" : value > 0 ? "inf" : "-inf";
  const [, sign, whole, fraction = "", power] = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(value.toExponential())!;
  const digits = whole + fraction, at = Number(power);
  const minus = Object.is(value, -0) ? "-" : sign;
  if (value !== 0 && (at < -4 || at >= 16)) {
    return `${minus}${whole}${fraction && `.${fraction}`}e${at < 0 ? "-" : "+"}${String(Math.abs(at)).padStart(2, "0")}`;
  }
  if (at < 0) return `${minus}0.${"0".repeat(-at - 1)}${digits}`;
  const padded = digits.padEnd(at + 1, "0");
  return `${minus}${padded.slice(0, at + 1)}.${padded.slice(at + 1) || "0"}`;
}

/** A number as it stands in the sheet: a whole one unless it is written with a point or an exponent. */
export function number(text: string): { value: number; cell: Cell } {
  if (/[.eE]/.test(text)) {
    if (!FLOAT.test(text)) throw new Broken("number");
    const value = Number(text.replaceAll("_", ""));
    return { value, cell: { n: floatText(value) } };
  }
  if (!INTEGER.test(text)) throw new Broken("number");
  const whole = BigInt(text.replaceAll("_", "").trim().replace(/^\+/, ""));
  return { value: Number(whole), cell: { n: whole.toString() } };
}

/** 40123.0 as 40123: a ticket's number is no fraction. */
export function whole(cell: Cell): Cell {
  if (cell === null || typeof cell !== "object" || !("n" in cell) || /^-?\d+$/.test(cell.n)) return cell;
  const value = Number(cell.n);
  return Number.isInteger(value) ? { n: BigInt(value).toString() } : cell;
}

const DAY_MS = 86_400_000;
const WINDOWS = Date.UTC(1899, 11, 30), MAC = Date.UTC(1904, 0, 1);
const FIRST = Date.parse("0001-01-01T00:00:00Z"), LAST = Date.parse("9999-12-31T23:59:59.999Z");
const NOT_A_DATE = "#VALUE!";
const two = (n: number) => String(n).padStart(2, "0");
const clock = (ms: number) => `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}`;
const fraction = (ms: number) => ms % 1000 ? `.${String(ms % 1000).padStart(3, "0")}000` : "";

function halfToEven(value: number): number {
  const down = Math.floor(value), rest = value - down;
  return rest > 0.5 || (rest === 0.5 && down % 2 !== 0) ? down + 1 : down;
}

/** openpyxl's from_excel. */
export function serialDate(value: number, mac: boolean, duration: boolean): Cell {
  if (duration) return durationText(value);
  if (!Number.isFinite(value)) return NOT_A_DATE;
  let day = Math.floor(value);
  const ms = halfToEven((value - day) * 86_400 * 1000);
  if (value >= 0 && value < 1 && ms < DAY_MS) return clock(ms) + fraction(ms);
  if (value > 0 && value < 60 && !mac) day += 1;  // the 29th of February 1900, which there never was
  const moment = (mac ? MAC : WINDOWS) + day * DAY_MS + ms;
  if (!(moment >= FIRST && moment <= LAST)) return NOT_A_DATE;
  const date = new Date(moment).toISOString();
  return { t: `${date.slice(0, 10)} ${date.slice(11, 19)}${fraction(((moment % 1000) + 1000) % 1000)}` };
}

/** str() of a timedelta, to the millisecond. */
function durationText(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) > 999_999_999) return NOT_A_DATE;
  const micros = halfToEven(value * 86_400_000_000);
  const seconds = Math.floor(micros / 1_000_000);
  const ms = seconds * 1000 + halfToEven((micros - seconds * 1_000_000) / 1000);
  const days = Math.floor(ms / DAY_MS), rest = ms - days * DAY_MS;
  return `${days ? `${days} day${Math.abs(days) === 1 ? "" : "s"}, ` : ""}${clock(rest).replace(/^0/, "")}${fraction(rest)}`;
}

const ISO = /^(?:((\d{4})-(\d{2})-(\d{2})))?T?((\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?)?Z?/;

/** A cell of the type "d", which holds its date as a text. */
export function isoDate(text: string): Cell {
  const at = ISO.exec(text);
  if (!at || (at[1] === undefined && at[5] === undefined)) throw new Broken("date");
  const day = at[1], time = at[5] && `${at[6]}:${at[7]}:${at[8] ?? "00"}${at[9] ? at[9].padEnd(7, "0") : ""}`;
  const real = Date.parse(`${day ?? "2000-01-01"}T${time?.slice(0, 8) ?? "00:00:00"}Z`);
  if (Number.isNaN(real) || (day && new Date(real).toISOString().slice(0, 10) !== day)) throw new Broken("date");
  if (!day) return time!;
  return { t: time ? `${day} ${time}` : day };
}
