// How many working days a leave entry takes. Weekends do not count; public holidays are not known.
import { daysBetween, weekday } from "../../shared/time.ts";

export type DayPart = "full" | "am" | "pm";
export type Span = { start_date: string; end_date: string; day_part: DayPart };

const WORKING = 5;

/** Monday to Friday, both ends included. */
export function weekdaysBetween(start: string, end: string): number {
  const days = daysBetween(start, end) + 1, first = weekday(start);
  const rest = Array.from({ length: days % 7 }, (_, at) => (first + at) % 7);
  return Math.floor(days / 7) * WORKING + rest.filter((day) => day < WORKING).length;
}

/** Half a day is always a single one. */
export const entryDays = ({ start_date, end_date, day_part }: Span): number =>
  day_part === "full" ? weekdaysBetween(start_date, end_date) : weekday(start_date) < WORKING ? 0.5 : 0;
