// The checks of the self-hosted schemas (backend/app/schemas.py) that are code there, under their
// names. The contract says where each applies.
import values from "../contract/values.json" with { type: "json" };
import { patternProblem } from "../modules/ticket_rules/pattern/pattern.ts";
import { readEmail } from "./email.ts";

/** Thrown by a check. Without a type it is what Pydantic makes of a ValueError. */
export class Problem extends Error {
  constructor(message: string, readonly type = "value_error", readonly ctx: Record<string, unknown> | undefined = type === "value_error" ? { error: {} } : undefined) {
    super(type === "value_error" && ctx && "error" in ctx ? `Value error, ${message}` : message);
  }
}

// deno-lint-ignore no-explicit-any
type Check = (value: any, before: Record<string, any>) => unknown;

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{0,58}[a-z0-9])$/;
const WEB_ADDRESS = /^https?:\/\/[A-Za-z0-9.-]+(?::(\d{1,5}))?(?:\/[\w./~-]*)?$/;
const ZONES = new Set(values.timezones);

function email(value: string): string {
  const read = readEmail(value);
  if ("email" in read) return read.email;
  throw new Problem(`value is not a valid email address: ${read.reason}`, "value_error", { reason: read.reason });
}

export const CHECKS: Record<string, Check> = {
  "EmailStr._validate": email,
  // what Python's split() takes for white space
  // deno-lint-ignore no-control-regex
  _one_space: (value) => typeof value === "string" ? value.split(/[\s\x1c-\x1f\x85]+/).filter(Boolean).join(" ") : value,
  _line: (value: string) => {
    if (/[^\P{C}]|[^\P{Z} ]/u.test(value)) throw new Problem("Use one line of text", "one_line");
    return value;
  },
  _known_zone: (value: string) => {
    if (!ZONES.has(value)) throw new Problem("Unknown time zone", "timezone");
    return value;
  },
  _domains: (domains: string[]) => {
    const tidy = domains.map((domain) => domain.trim().toLowerCase().replace(/^@/, ""));
    if (!tidy.every((domain) => DOMAIN.test(domain))) {
      throw new Problem("Enter email domains such as example.com, separated by commas", "email_domain");
    }
    return [...new Set(tidy)];
  },
  _web_address: (value: string) => {
    const port = value && WEB_ADDRESS.exec(value)?.[1];
    if (value && (!WEB_ADDRESS.test(value) || (port !== undefined && (Number(port) === 0 || Number(port) > 65535)))) {
      throw new Problem("Enter an address such as https://helpdesk.example.com", "web_address");
    }
    return value.replace(/\/+$/, "");
  },
  "LeaveIn.end_not_before_start": (end: string, { start_date }) => {
    if (start_date && end < start_date) throw new Problem("end_date cannot be before start_date");
    return end;
  },
  "LeaveIn.half_day_single_day_only": (part: string, { start_date, end_date }) => {
    if (part !== "full" && start_date && end_date && start_date !== end_date) {
      throw new Problem("Half-day (AM/PM) applies to a single day only");
    }
    return part;
  },
  "GapAckIn.ordered": (value: { date_from: string; date_to: string }) => {
    if (value.date_to < value.date_from) throw new Problem("date_to must be on or after date_from");
    return value;
  },
  "TicketRuleIn.valid_regex": (pattern: string) => {
    const problem = patternProblem(pattern);
    if (problem !== null) throw new Problem(`This pattern can't be used: ${problem}`);
    return pattern;
  },
};
