// One part of a file as it will be stored: names out, dates read, labels given (backend/app/routes/tickets.py,
// _prepare). No name leaves here.
import values from "../../contract/tickets.json" with { type: "json" };
import { clock, wall } from "../../shared/clock.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { ident, join, sql } from "../../shared/sql.ts";
import { type Person, TextCleaner, uinsOf } from "../tickets/people.ts";
import { compiledRules, explain } from "../ticket_rules/classify.ts";
import { type Cell, cellText, cut, isBlank, strip } from "./cells.ts";
import { type Moment, parseStamp, readDate } from "./dates.ts";
import type { PartIn } from "./wire.ts";
import { DATE_FIELDS } from "./match.ts";
import { type Plan, type PlannedSheet, TEXT_FIELDS } from "./plan.ts";
import { type Answer, surveyAnswer } from "./surveys.ts";

/** The fields that name somebody. */
export const PEOPLE = ["caller", "assigned_to"];
const FREE_TEXT = ["description", "resolution_notes"], WORDING = ["question", "survey"] as const;
const LIMITS = values.text_limits as Record<string, number | null>;
/** The columns of a stored row, in the order in which a part keeps them. */
export const STORED = [...TEXT_FIELDS, ...DATE_FIELDS, "team", "kind", "topic", "application"];

type Fields = Record<string, string | null>;
export interface Prepared {
  rows: unknown[][];
  people: Person[];
  unparsed: number;
}

/** The team of an assignment group. The starter values have no GROUP_RULES, so it is the group as
 * written; app.ticket_taxonomy.norm_group has the rest when they do. */
export const teamOf = (group: string): string => strip(group);

const disagrees = (): never => refuse(422, "This part does not agree with the start of the import. Import the file again.");

/** The clock on the wall of the organisation at a moment that says how far it is ahead of UTC. */
function localWall({ wall: said, ahead }: Moment, zone: string): string {
  if (ahead === null) return said;
  const moment = Date.parse(`${said.replace(" ", "T")}Z`) - ahead * 60_000;
  return new Date(wall(moment, zone)).toISOString().slice(0, 19).replace("T", " ");
}

function fieldsOf(row: readonly Cell[], { fields, missing }: PlannedSheet, plan: Plan, zone: string): { ticket: Fields; unparsed: number } {
  const ticket: Fields = {};
  let unparsed = 0;
  for (const field of TEXT_FIELDS) ticket[field] = "";
  for (const field of DATE_FIELDS) ticket[field] = null;
  fields.forEach((field, i) => {
    const cell = row[i];
    if (DATE_FIELDS.includes(field)) {
      const read = plan.order === null ? parseStamp(cell) : readDate(cell)[plan.order === "mdy" ? 1 : 0];
      ticket[field] = read === null ? null : typeof read === "string" ? read : localWall(read, zone);
      if (read === null && !isBlank(cell)) unparsed += 1;
    } else {
      const text = strip(cellText(cell));
      ticket[field] = LIMITS[field] === null ? text : cut(text, LIMITS[field]!);
    }
    // what the start said is empty would be lost without a word
    if (ticket[field] && missing.includes(field)) disagrees();
  });
  return { ticket, unparsed };
}

/** The newest row on file of each of these tickets, for what the sheet does not say. */
async function earlier(db: Db, system: string, numbers: readonly string[]): Promise<Map<string, Fields>> {
  const rows = await db.all<Fields & { number: string }>(sql`
    select distinct on (r.number) r.*, ${join(DATE_FIELDS.map((field) => sql`(r.${ident(field)} at time zone 'UTC')::text as ${ident(field)}`), ", ")} from ticket_rows r join ticket_batches b on b.id = r.batch_id
    where r.number = any(${[...new Set(numbers)].filter(Boolean)}) and b.system = ${system} order by r.number, r.id desc`);
  return new Map(rows.map((row) => [row.number, row]));
}

export async function prepareTickets(db: Db, plan: Plan, sheet: PlannedSheet, part: PartIn): Promise<Prepared> {
  const { zone } = await clock(db);
  const read = part.rows.map((row) => fieldsOf(row, sheet, plan, zone));
  const before = sheet.missing.length ? await earlier(db, plan.system, read.map(({ ticket }) => ticket.number!)) : new Map<string, Fields>();
  const tickets = read.map(({ ticket }) => {
    const known = before.get(ticket.number!);
    return known ? { ...ticket, ...Object.fromEntries(sheet.missing.map((field) => [field, known[field]])) } : ticket;
  });
  const { of: uin, people } = await uinsOf(db, tickets.flatMap((ticket) => PEOPLE.map((field) => ticket[field]!)));
  const cleaner = new TextCleaner([...part.names, ...tickets.flatMap((ticket) => PEOPLE.map((field) => ticket[field]!))]);
  await cleaner.prepare(db, tickets.flatMap((ticket) => FREE_TEXT.map((field) => ticket[field]!)));
  const rules = await compiledRules(db);
  const rows = tickets.map((ticket) => {
    const names = PEOPLE.map((field) => ticket[field]!);
    const clean: Fields = { ...ticket };
    for (const field of PEOPLE) clean[field] = uin(ticket[field]!);
    for (const field of FREE_TEXT) clean[field] = cleaner.clean(ticket[field]!, names);
    const { kind, topic, application } = explain(clean as Record<"description" | "incident_type" | "category" | "subcategory", string>, rules);
    const labels: Fields = { team: teamOf(ticket.assignment_group!), kind: kind.value, topic: topic.value, application: application.value };
    return STORED.map((column) => labels[column] ?? clean[column]);
  });
  return { rows, people, unparsed: read.reduce((n, { unparsed }) => n + unparsed, 0) };
}

/** Survey answers with people taken out of the wording. */
export async function prepareAnswers(db: Db, sheet: PlannedSheet, part: PartIn): Promise<Prepared> {
  const fields = sheet.fields as Parameters<typeof surveyAnswer>[0];
  const answers = part.rows.map((row) => surveyAnswer(fields, row)).filter((answer): answer is Answer => answer !== null);
  const cleaner = new TextCleaner([]);
  await cleaner.prepare(db, answers.flatMap((answer) => WORDING.map((field) => answer[field])));
  const rows = answers.map((a) => [a.instance, cleaner.clean(a.question), cleaner.clean(a.survey), a.ticket, a.taken_at, a.value, a.low, a.high]);
  return { rows, people: [], unparsed: 0 };
}
