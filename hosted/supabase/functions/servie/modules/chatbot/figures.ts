// The ticket figures that the model may look up for somebody who manages IT help and may see tickets
// (backend/app/chat_stats.py). They come from the endpoints behind the ticket pages, so there is no second
// way of counting, and each use checks the person's access again. The arguments are the model's: anything
// may be in them, and whatever is wrong goes back to it as {"error": ...}.
import { TOOL_CHARS, type Tools } from "../../ai/provider.ts";
import endpoints from "../../contract/endpoints.json" with { type: "json" };
import { accessOf, atLeast, type Grants } from "../../shared/access.ts";
import { clock } from "../../shared/clock.ts";
import type { Again, Context } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import type { Member } from "../../shared/enter.ts";
import { Refusal } from "../../shared/errors.ts";
import { readInput, type Takes } from "../../shared/input.ts";
import { ticketWords } from "../../shared/profile.ts";
import { settings } from "../../shared/settings.ts";
import { ident, sql } from "../../shared/sql.ts";
import { DATASETS, datasetBounds } from "../../shared/ticket_dates.ts";
import { addDays, addMonths, weekday } from "../../shared/time.ts";
import { routes as insight } from "../ticket_insight/routes.ts";
import { routes as tickets } from "../tickets/routes.ts";

const RANKED = 8;
const DESCRIPTION_CHARS = 160;
const MOST_ROWS = 20;
const LABELS = ["topic", "application", "team", "department", "priority"] as const;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The person's rights now, not when the question came. */
export const maySeeFigures = (access: Grants) => atLeast(access.tickets, "view") && atLeast(access.ask, "manage");

const dayText = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

function specs(scope: string) {
  const text = (description: string) => ({ type: "string", description });
  const label = (of: string) => text(`Keep only this ${of}. Must be an exact, existing label.`);
  const shared = {
    date_from: text("Start date, inclusive, as YYYY-MM-DD."),
    date_to: text("End date, inclusive, as YYYY-MM-DD."),
    scope: { type: "string", enum: ["", "incident", "interaction"], description: `Dataset: '' for both, ${scope}` },
    topic: label("topic"), application: label("application"), team: label("team"), department: label("department"), priority: label("priority"),
    family: text("Keep only this topic family (a group of topics), as a summary names it."),
    kind: { type: "string", enum: ["", "Issue", "Enquiry"] },
    state: text("Keep only tickets in exactly this state."),
    noise: { type: "string", enum: ["hide", "show"], description: "hide (default) leaves out alert and facilities tickets." },
  };
  const required = ["date_from", "date_to"];
  return [
    {
      name: "ticket_summary",
      description: "Ticket figures for a date range: totals, how many are open, the change against a comparison period, resolution times, and the busiest "
        + "topics, families, applications and teams.",
      parameters: {
        type: "object", required,
        properties: { ...shared, compare: { type: "string", enum: ["prev", "yoy", "none"], description: "The previous period (default), the same a year ago, or none." } },
      },
    },
    {
      name: "ticket_list",
      description: "A short list of single tickets. Only for questions about specific tickets, not totals. When truncated is true, say that only rows_shown of the total are listed.",
      parameters: {
        type: "object", required,
        properties: {
          ...shared, limit: { type: "integer", minimum: 1, maximum: MOST_ROWS },
          sort: { type: "string", enum: ["-opened", "slowest"], description: "Most recent first (default), or longest to resolve first." },
        },
      },
    },
  ];
}

/** Today's date with the usual ranges worked out, how far the data goes, and the rules for figures. */
async function briefOf(db: Db): Promise<string> {
  const { today, zoneName } = await clock(db);
  const bounds = await datasetBounds(db);
  const through = DATASETS.map((name) => `${name} through ${bounds[name].last ? dayText(bounds[name].last!) : "no data yet"}`).join(", ");
  const week = addDays(today, -weekday(today)), month = `${today.slice(0, 7)}-01`;
  const ranges = [
    ["today", today, today], ["this week so far", week, today], ["last week", addDays(week, -7), addDays(week, -1)],
    ["this month so far", month, today], ["last month", addMonths(month, -1), addDays(month, -1)],
  ].map(([name, from, to]) => `${name}: ${from} to ${to}`).join("; ");
  return [
    `Today is ${DAYS[weekday(today)]} ${dayText(today)} (${zoneName}). Weeks run Monday to Sunday. Use these date ranges as given: ${ranges}.`,
    `Ticket data is up to date: ${through}.`,
    "Use the ticket_summary tool for totals, trends and rankings over a date range, and ticket_list for a short list of matching tickets. "
    + "For several topics or applications call the tool once for each.",
    "For service desk figures the tool results are the sources: this replaces the rule to answer only from the sources given. Every answer with figures "
    + "states the exact dates and filters used. Never derive or combine numbers the tools did not return. If a tool returns an error, or the question needs a "
    + "field the data lacks, say \"the ticket data doesn't record that\". A period before period.data_from has no data, which is not the same as zero "
    + "tickets. When totals.compared_to is set, the data stops inside the period and the change compares the same leading days.",
    "Facts that are not in the ticket data may come from general knowledge: label them 'based on general knowledge, not our records'.",
  ].join("\n\n");
}

class Wrong extends Error {}

/** Two letters at a time: how alike two labels are, from 0 to 1. */
function likeness(a: string, b: string): number {
  const pairs = (text: string) => Array.from({ length: Math.max(text.length - 1, 0) }, (_, at) => text.slice(at, at + 2).toLowerCase());
  const [mine, theirs] = [pairs(a), pairs(b)];
  const shared = mine.filter((pair) => {
    const at = theirs.indexOf(pair);
    if (at >= 0) theirs.splice(at, 1);
    return at >= 0;
  });
  return 2 * shared.length / (mine.length + shared.length + theirs.length || 1);
}

async function checkLabels(db: Db, args: Record<string, unknown>): Promise<void> {
  for (const name of LABELS) {
    const value = args[name];
    if (!value) continue;
    const known = await db.values<string>(sql`select distinct ${ident(name)} from ticket_rows where ${ident(name)} <> ''`);
    if (known.includes(String(value))) continue;
    const close = known.map((label) => ({ label, like: likeness(label, String(value)) })).filter(({ like }) => like >= 0.5)
      .sort((a, b) => b.like - a.like).slice(0, 3).map(({ label }) => label);
    throw new Wrong(`Unknown ${name} '${value}'.${close.length ? ` Close matches: ${close.join(", ")}` : ""}`);
  }
}

function checked(name: string, args: unknown): Record<string, string> {
  if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Wrong("the arguments must be an object");
  const allowed = Object.keys(specs("").find((spec) => spec.name === name)!.parameters.properties);
  const extra = Object.keys(args).find((key) => !allowed.includes(key));
  if (extra) throw new Wrong(`${extra}: there is no such filter`);
  const read = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => [key, String(value)]));
  for (const key of ["date_from", "date_to"]) if (!DAY.test(read[key] ?? "")) throw new Wrong(`${key}: a date as YYYY-MM-DD is needed`);
  return read;
}

type Endpoint = "GET /api/tickets/insight" | "GET /api/tickets/rows";
// deno-lint-ignore no-explicit-any
type Answer = { data: any; meta?: { total: number } };

/** Calls the ticket pages' own endpoint, with what it takes checked as if the page had asked. */
async function page(c: { db: Db; user: Member; access: Grants }, key: Endpoint, query: Record<string, string>): Promise<Answer> {
  const route = { ...insight, ...tickets }[key];
  if (!route) throw new Wrong("The ticket figures are not available.");
  const input = readInput(endpoints[key] as unknown as Takes, {}, new URLSearchParams(query), undefined);
  return await (route as unknown as (c: Partial<Context>) => Promise<Answer>)({ ...c, ...input } as Partial<Context>);
}

// deno-lint-ignore no-explicit-any
const ranked = (rows: any[]) => rows.slice(0, RANKED).map(({ label, count, prev, delta_pct }) => ({ label, count, prev, delta_pct }));

async function summary(c: { db: Db; user: Member; access: Grants }, args: Record<string, string>) {
  const { data } = await page(c, "GET /api/tickets/insight", args);
  const { period, totals, resolution } = data;
  const bounds = await datasetBounds(c.db);
  const firsts = DATASETS.filter((name) => !args.scope || args.scope === name).flatMap((name) => bounds[name].first ?? []);
  return {
    period: {
      label: period.label, date_from: period.date_from, date_to: period.date_to, prev_from: period.prev_from, prev_to: period.prev_to,
      partial: period.partial, data_from: firsts.sort()[0] ?? null, data_through: period.data_through,
    },
    totals: {
      total: totals.total, issues: totals.issues, enquiries: totals.enquiries, open: totals.open, prev_total: totals.prev?.total ?? null,
      prev_from: totals.prev_from, prev_to: totals.prev_to, compared: totals.compared, compared_to: totals.compared_to,
      change: totals.delta.total, change_pct: totals.delta_pct.total,
    },
    resolution: resolution && { count: resolution.count, median_hours: resolution.median_hours, p90_hours: resolution.p90_hours },
    topics: ranked(data.topics), families: ranked(data.families), applications: ranked(data.applications), teams: ranked(data.teams),
    findings: data.findings.slice(0, 5).map((finding: { text: string }) => finding.text),
  };
}

async function list(c: { db: Db; user: Member; access: Grants }, { sort, limit, ...args }: Record<string, string>) {
  const most = Math.min(Math.max(Math.trunc(Number(limit) || MOST_ROWS), 1), MOST_ROWS);
  const { data, meta } = await page(c, "GET /api/tickets/rows", { noise: "hide", ...args, limit: String(most), sort: sort === "slowest" ? "-resolution" : "-opened" });
  // never who called or who was assigned
  const rows = (data as Record<string, string | null>[]).map((row) => ({
    number: row.number, opened: row.opened?.slice(0, 10) ?? null, topic: row.topic, application: row.application, team: row.team, state: row.state,
    priority: row.priority, resolution_hours: row.resolution_hours, description: [...row.description ?? ""].slice(0, DESCRIPTION_CHARS).join(""),
  }));
  const total = meta?.total ?? rows.length;
  // whole rows only, as many as fit; marks for people can make them a little longer
  for (let shown = rows.length;; shown -= 1) {
    const out = { total, rows_shown: shown, truncated: shown < total, rows: rows.slice(0, shown) };
    if (!shown || JSON.stringify(out).length <= TOOL_CHARS * 0.9) return out;
  }
}

/** The tools for one question. The transaction of the question has ended by the time that they run. */
export async function figures(db: Db, user: Member, again: () => Again): Promise<Tools> {
  const { scope } = ticketWords(await settings(db));
  return {
    brief: await briefOf(db),
    specs: specs(scope),
    async run(name, args) {
      if (name !== "ticket_summary" && name !== "ticket_list") return { error: `Unknown tool '${name}'` };
      try {
        return await again()(async (db) => {
          const person = await db.one<Member>(sql`select * from users where id = ${user.id} and status = 'active'`);
          const access = person && await accessOf(db, person);
          if (!person || !access || !maySeeFigures(access)) throw new Wrong("This person may not see ticket figures.");
          const read = checked(name, args);
          await checkLabels(db, read);
          return await (name === "ticket_summary" ? summary : list)({ db, user: { ...user, ...person }, access }, read);
        });
      } catch (error) {
        if (error instanceof Wrong) return { error: error.message };
        if (error instanceof Refusal) return { error: typeof error.detail === "string" ? error.detail : "The arguments were not right." };
        console.error("a figures tool failed", name, error instanceof Error ? error.name : "");
        return { error: "Something went wrong running that tool." };
      }
    },
  };
}
