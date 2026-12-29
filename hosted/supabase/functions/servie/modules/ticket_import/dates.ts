// Dates in exports from any system (backend/app/ticket_dates.py): what a text can mean, and which of
// day and month comes first in a whole file. The browser counts every row of a file with this, and the
// function reads the dates with it. 03/04/2026 alone never says, so it is reported, not guessed.
import { type Cell, cellText, strip } from "./cells.ts";

export const ORDERS = ["dmy", "mdy", "iso"] as const;
export const KINDS = ["day_first", "month_first", "either", "clear", "unreadable"] as const;
export type Order = typeof ORDERS[number];
export type Kind = typeof KINDS[number];
export type Counts = Record<Kind, number>;
/** The clock on the wall, `2026-12-03 08:15:00`, and the minutes that it is ahead of UTC where the text says so. */
export interface Moment {
  wall: string;
  ahead: number | null;
}

const TIME = "(?:(?:\\s*[T,]\\s*|\\s+)(?<hour>\\d{1,2}):(?<minute>\\d{2})(?::(?<second>\\d{2})(?:[.,]\\d+)?)?" +
  "\\s*(?<half>[AaPp]\\.?[Mm]\\.?)?\\s*(?<zone>Z|UTC|GMT|[+-]\\d{2}:?\\d{2})?)?$";
const DAY_NAME = "^(?:[A-Za-z]{3,9},?\\s+)?";
const YEAR_FIRST = new RegExp("^(?<y>\\d{4})(?<sep>[/.-])(?<m>\\d{1,2})\\k<sep>(?<d>\\d{1,2})" + TIME);
// two figures for the year only after / or ., since 26-12-25 may also begin with it
const YEAR_LAST = new RegExp(
  "^(?<a>\\d{1,2})(?:(?<sep>[/.])(?<b>\\d{1,2})\\k<sep>(?<y>\\d{4}|\\d{2})|-(?<b2>\\d{1,2})-(?<y2>\\d{4}))" + TIME);
const NAMED = [
  new RegExp(DAY_NAME + "(?<d>\\d{1,2})[\\s/.-]+(?<name>[A-Za-z]{3,9})\\.?,?[\\s/.-]+(?<y>\\d{4}|\\d{2})" + TIME),
  new RegExp(DAY_NAME + "(?<name>[A-Za-z]{3,9})\\.?\\s+(?<d>\\d{1,2}),?\\s+(?<y>\\d{4})" + TIME),
];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MAX_TEXT = 60;  // longer is not a date
const FIRST_YEAR = 1970;

type Groups = Record<string, string | undefined>;
const two = (n: number) => String(n).padStart(2, "0");

/** The moment, or null where the calendar has none. */
function moment(year: number, month: number, day: number, hour: number, minute: number, second: number): string | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (day > [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]) return null;
  return `${String(year).padStart(4, "0")}-${two(month)}-${two(day)} ${two(hour)}:${two(minute)}:${two(second)}`;
}

function build(at: Groups, year: string, month: number, day: string): Moment | null {
  let hour = Number(at.hour ?? 0);
  if (at.half) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + ("Pp".includes(at.half[0]) ? 12 : 0);
  }
  const whole = Number(year) + (year.length === 2 ? 2000 : 0);
  const wall = moment(whole, month, Number(day), hour, Number(at.minute ?? 0), Number(at.second ?? 0));
  if (wall === null || whole < FIRST_YEAR) return null;
  if (!at.zone) return { wall, ahead: null };
  const zone = /^([+-])(\d{2}):?(\d{2})$/.exec(at.zone);
  if (!zone) return { wall, ahead: 0 };
  // strptime's %z: under a day, and no more than 59 minutes
  if (Number(zone[2]) > 23 || Number(zone[3]) > 59) return null;
  return { wall, ahead: (Number(zone[2]) * 60 + Number(zone[3])) * (zone[1] === "-" ? -1 : 1) };
}

function monthOf(name: string): number {
  const plain = name.toLowerCase() === "sept" ? "sep" : name.toLowerCase();
  return MONTHS.findIndex((month) => plain === month || plain === month.slice(0, 3)) + 1;
}

/** What a cell means with the day first, and with the month first: the same twice when it can only mean
 * one thing, and neither when it is no date. */
export function readDate(cell: Cell): [Moment | null, Moment | null] {
  if (cell !== null && typeof cell === "object" && "t" in cell) return twice({ wall: cell.t, ahead: null });
  const text = strip(cellText(cell));
  if (text.length > MAX_TEXT || !/\d/.test(text)) return [null, null];
  let at = YEAR_FIRST.exec(text)?.groups as Groups | undefined;
  if (at) return twice(build(at, at.y!, Number(at.m), at.d!));
  at = YEAR_LAST.exec(text)?.groups;
  if (at) {
    const a = at.a!, b = (at.b ?? at.b2)!, year = (at.y ?? at.y2)!;
    return [build(at, year, Number(b), a), build(at, year, Number(a), b)];
  }
  for (const pattern of NAMED) {
    at = pattern.exec(text)?.groups;
    const month = at && monthOf(at.name!);
    if (at && month) return twice(build(at, at.y!, month, at.d!));
  }
  return [null, null];
}

const twice = (found: Moment | null): [Moment | null, Moment | null] => [found, found];

export function kindOf(cell: Cell): Kind {
  const [day, month] = readDate(cell);
  if (day?.wall === month?.wall) return day ? "clear" : "unreadable";
  if (day && month) return "either";
  return day ? "day_first" : "month_first";
}

export const noCounts = (): Counts => ({ day_first: 0, month_first: 0, either: 0, clear: 0, unreadable: 0 });

/** The order all the date columns of a file bear out: dmy, mdy, iso (no order needed) or ambiguous
 * (nothing tells, or some rows say one and some the other). */
export function settle(columns: readonly Counts[]): Order | "ambiguous" {
  const [day, month, either] = (["day_first", "month_first", "either"] as const).map((k) => columns.reduce((n, c) => n + c[k], 0));
  if (day && month) return "ambiguous";
  if (day || month) return day ? "dmy" : "mdy";
  return either ? "ambiguous" : "iso";
}

/** Whether any cell counted so gives a date in this order. */
export const anyDate = (counts: Counts, order: Order): boolean =>
  counts.clear + counts.either + counts[order === "mdy" ? "month_first" : "day_first"] > 0;

const STAMPS = [
  /^(?<d>\d{1,2})\/(?<m>\d{1,2})\/(?<y>\d{4})\s+(?<hour>\d{1,2}):(?<minute>\d{1,2})(?::(?<second>\d{1,2}))?$/,
  /^(?<y>\d{4})-(?<m>\d{1,2})-(?<d>\d{1,2})\s+(?<hour>\d{1,2}):(?<minute>\d{1,2}):(?<second>\d{1,2})$/,
];

/** A date of a file that comes without a match: ServiceNow's own forms only (routes/tickets.py, _parse_when). */
export function parseStamp(cell: Cell): string | null {
  if (cell === null || typeof cell === "boolean") return null;
  if (typeof cell === "object") return "t" in cell && cell.t.length > 10 ? cell.t : null;  // a day alone is none
  const text = strip(cell);
  const at = STAMPS.map((form) => form.exec(text)).find(Boolean)?.groups;
  // strptime takes a leap second as the last one; datetime then refuses it
  return at ? moment(Number(at.y), Number(at.m), Number(at.d), Number(at.hour), Number(at.minute), Number(at.second ?? 0)) : null;
}
