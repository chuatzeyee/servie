// A year of invented tickets of both kinds, up to yesterday: always the same apart from the dates.
import { addDays, weekday } from "../../shared/time.ts";
import { compiledRules, explain } from "../ticket_rules/classify.ts";
import type { Sample } from "./sample.ts";

const DAYS = 364;
const HOUR = 3_600_000;
/** What was asked, its category, how it was solved, how often. The organisation's rules say what it is. */
const TICKETS = [
  ["Password expired, cannot sign in", "Account", "Reset the password and tested the sign-in.", 6],
  ["Authenticator app moved to a new phone", "Account", "Registered the new phone for MFA.", 5],
  ["Laptop battery drains within an hour", "Hardware", "Replaced the battery.", 3],
  ["Printer on level 2 shows a toner error", "Printer", "Replaced the toner.", 3],
  ["Cannot connect to the VPN from home", "Network", "Updated the VPN client.", 4],
  ["Wi-Fi drops in the meeting rooms", "Network", "Moved the access point.", 3],
  ["Outlook does not show the shared calendar", "Email", "Added the calendar again.", 3],
  ["Please install Tableau", "Software", "Installed from the software centre.", 3],
  ["New joiner needs a laptop and accounts", "Request", "Prepared the laptop and accounts.", 2],
  ["Access to the finance shared folder", "Access", "Added to the folder's group.", 2],
  ["Projector in the large room has no picture", "Meeting room", "Replaced the cable.", 1],
] as const;
const ALERT = ["Monitoring alert: disk threshold exceeded", "Monitoring", "Cleared old logs.", 0] as const;
const WEIGHTED = TICKETS.flatMap((ticket) => Array.from({ length: ticket[3] }, () => ticket));
const DEPARTMENTS = ["Finance", "Design", "Research", "Operations"];
const GROUPS = ["Service Desk", "Field Support", "Infrastructure"];
const HOURS = [2, 5, 20, 26, 50, 70, 90, 140];
/** Ticket data holds no names: these stand for four invented callers and the four sample people. */
const CALLERS = ["UIN-0000000101", "UIN-0000000102", "UIN-0000000103", "UIN-0000000104"];
const HELPERS = ["UIN-0000000201", "UIN-0000000202", "UIN-0000000203", "UIN-0000000204"];
const QUESTION = "How satisfied are you with the help you received?";

/** Numbers from 0 to 1 that are the same on every run (mulberry32). */
function dice(seed: number) {
  let state = seed;
  const roll = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { roll, pick: <T>(from: readonly T[]) => from[Math.floor(roll() * from.length)] };
}

type Labels = Map<string, { kind: string; topic: string; application: string }>;
const wall = (at: number) => new Date(at).toISOString().slice(0, 19);

function ticket(labels: Labels, { roll, pick }: ReturnType<typeof dice>, walkUp: boolean, number: string, day: string, today: string) {
  const [description, category, solved] = !walkUp && roll() < 0.12 ? ALERT : pick(WEIGHTED);
  const opened = Date.parse(`${day}T09:00:00Z`) + Math.floor(roll() * 8 * 60) * 60_000;
  const hours = walkUp ? 0.1 + roll() * 0.5 : pick(HOURS) * (0.7 + roll() * 0.5);
  const done = wall(opened + hours * HOUR);
  const finished = done.slice(0, 10) < today;
  const group = pick(GROUPS);
  const state = walkUp ? (roll() < 0.93 ? "Closed Complete" : "Closed Abandoned") : finished ? "Closed" : "In Progress";
  return {
    number, opened: wall(opened), resolved_at: finished ? done : null, closed_at: finished ? done : null,
    priority: walkUp ? "" : pick(["2 - High", "3 - Moderate", "4 - Low"]),
    caller: pick(CALLERS), department: pick(DEPARTMENTS), category, description, state, assignment_group: group, team: group,
    assigned_to: pick(HELPERS), location: "Sample office", resolution_notes: finished ? solved : "", ...labels.get(description)!,
  };
}

export async function addTickets(s: Sample, uploader: number): Promise<void> {
  const chance = dice(12), rules = await compiledRules(s.db);
  const labels: Labels = new Map([...TICKETS, ALERT].map(([description, category]) => {
    const { kind, topic, application } = explain({ description, category, incident_type: "", subcategory: "" }, rules);
    return [description, { kind: kind.value, topic: topic.value, application: application.value }];
  }));
  const batches = await s.put("ticket_batches", ["interaction", "incident"].map((dataset) => ({
    filename: `sample-${dataset}s`, dataset, system: "sample", uploaded_by_id: uploader,
  })));
  const rows = Array.from({ length: DAYS }, (_, at) => DAYS - at).flatMap((back) => {
    const day = addDays(s.today, -back);
    if (weekday(day) >= 5) return [];
    const busier = back < DAYS / 3 ? 1 : 0;
    return batches.flatMap((batch_id, at) =>
      Array.from({ length: 1 + Math.floor(chance.roll() * (at === 0 ? 2 + busier : 2)) }, () => ({ day, batch_id, walkUp: at === 0 })));
  }).map(({ day, batch_id, walkUp }, at) =>
    ({ batch_id, ...ticket(labels, chance, walkUp, `SAMPLE-${String(at + 1).padStart(5, "0")}`, day, s.today) }));
  await s.add("ticket_rows", rows);
  await s.countRows(batches);
  await s.put("survey_results", rows.filter((row, at) => at % 8 === 0 && row.closed_at).map((row) => ({
    instance: `S-${row.number}`, question: QUESTION, survey: "IT service", ticket: row.number, taken_at: row.closed_at,
    value: chance.pick([3, 4, 4, 5, 5]), low: 1, high: 5,
  })));
}
