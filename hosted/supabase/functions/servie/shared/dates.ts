// A date as Pydantic reads one, with its words for what is wrong.
import { Problem } from "./checks.ts";

const DAY = 86_400;
const valid = "Input should be a valid date or datetime, ";
const parsing = (error: string) => new Problem(valid + error, "date_from_datetime_parsing", { error });

function days(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function calendar(text: string): string {
  if (text.length < 10) throw parsing("input is too short");
  const [year, first, month, second, day] = [text.slice(0, 4), text[4], text.slice(5, 7), text[7], text.slice(8, 10)];
  if (!/^\d{4}$/.test(year)) throw parsing("invalid character in year");
  if (first !== "-") throw parsing("invalid date separator, expected `-`");
  if (!/^\d{2}$/.test(month)) throw parsing("invalid character in month");
  if (second !== "-") throw parsing("invalid date separator, expected `-`");
  if (!/^\d{2}$/.test(day)) throw parsing("invalid character in day");
  if (+month < 1 || +month > 12) throw parsing("month value is outside expected range of 1-12");
  if (+day < 1 || +day > days(+year, +month)) throw parsing("day value is outside expected range");
  if (year === "0000") throw parsing("year 0 is out of range");
  return text.slice(0, 10);
}

function fromSeconds(seconds: number): string {
  const whole = Math.abs(seconds) > 2e10 ? seconds / 1000 : seconds;  // as milliseconds
  if (whole % DAY) throw new Problem("Datetimes provided to dates should have zero time - e.g. be exact dates", "date_from_datetime_inexact", undefined);
  return new Date(whole * 1000).toISOString().slice(0, 10);
}

export function readDate(value: unknown): string {
  if (typeof value === "number") return fromSeconds(value);
  if (typeof value !== "string") throw new Problem("Input should be a valid date", "date_type", undefined);
  const text = value;
  if (/^[+-]?\d{1,18}(\.\d+)?$/.test(text)) return fromSeconds(Number(text));
  const day = calendar(text);
  const rest = text.slice(10);
  if (!rest) return day;
  const time = /^[Tt _](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|z|[+-]\d{2}:?\d{2})?$/.exec(rest);
  if (!time) throw parsing(/^[Tt _]/.test(rest) ? "input is too short" : "unexpected extra characters at the end of the input");
  if (Number(time[1]) || Number(time[2]) || Number(time[3] ?? 0) || Number(time[4] ?? 0)) {
    throw new Problem("Datetimes provided to dates should have zero time - e.g. be exact dates", "date_from_datetime_inexact", undefined);
  }
  return day;
}
