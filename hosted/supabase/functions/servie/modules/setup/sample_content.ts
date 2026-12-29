// The rows of the sample data (backend/app/sample_content.py): invented people at example.com and a few
// of everything that the modules switched on show, on dates counted from today.
import values from "../../contract/values.json" with { type: "json" };
import { sql } from "../../shared/sql.ts";
import { addInventory } from "./sample_inventory.ts";
import type { Sample } from "./sample.ts";
import { addTickets } from "./sample_tickets.ts";

const PEOPLE = [["Robin Sample", "Team Lead"], ["Alex Sample", "Engineer"], ["Kim Sample", "Engineer"], ["Sam Sample", "Technician"]];
export const PEOPLE_ADDED = PEOPLE.length;

const address = (name: string) => `${name.toLowerCase().replaceAll(" ", ".")}@example.com`;

export async function build(s: Sample): Promise<void> {
  const on = (...modules: string[]) => modules.some((module) => s.on.has(module));
  const people = await addPeople(s);
  const tasks = on("tasks", "workload") ? await addTasks(s, people) : [];
  if (on("inventory", "stocktake")) await addInventory(s, people);
  if (on("huddles")) await addHuddles(s, people, tasks);
  if (on("leave")) await addLeave(s, people);
  if (on("requests")) await addRequests(s);
  if (on("tickets")) await addTickets(s, people[0]);
  if (on("ask")) await addQuestions(s);
}

/** Active, so that they appear in lists. Nobody can sign in as them: example.com has no accounts. */
async function addPeople(s: Sample): Promise<number[]> {
  const profile_id = await s.db.value<number>(sql`select id from access_profiles where name = ${values.default_joiner}`) ?? null;
  return s.put("users", PEOPLE.map(([full_name, title]) => ({ email: address(full_name), full_name, title, status: "active", profile_id })));
}

async function addTasks(s: Sample, [robin, alex, kim, sam]: number[]): Promise<{ id: number; title: string }[]> {
  const listed = await s.db.values<string>(sql`select key from task_categories order by sort, key`);
  const plain = { description: "", raise_at_huddle: false, approval_needed: "", approval_due: null as string | null, blocked_on: "" };
  const task = (n: number, title: string, owner_id: number, status: string, priority: string, start: number, end: number, more: Partial<typeof plain> = {}) => ({
    title, owner_id, status, priority, start_date: s.day(start), end_date: s.day(end),
    category: listed.length ? listed[n % listed.length] : "", ...plain, ...more,
  });
  const rows = [
    task(0, "Replace the oldest laptops", alex, "in_progress", "high", -10, 12,
      { description: "Twelve laptops are out of warranty.", raise_at_huddle: true }),
    task(3, "Order the replacement laptops", robin, "in_progress", "normal", -6, 5, { approval_needed: "Budget", approval_due: s.day(9) }),
    task(1, "Improve Wi-Fi in the meeting rooms", kim, "blocked", "urgent", -14, 2,
      { blocked_on: "Delivery of two access points", raise_at_huddle: true }),
    task(5, "Label the cables in the store room", sam, "backlog", "low", 3, 20),
    task(2, "Update the guide for new joiners", kim, "in_progress", "normal", -8, -1),
    task(4, "Review who has administrator access", robin, "done", "normal", -20, -4),
  ];
  const [laptops, order, wifi] = await s.put("tasks", rows);
  await s.add("task_tags", [{ task_id: laptops, tag: "hardware" }, { task_id: wifi, tag: "network" }], "task_id");
  await s.add("task_checklist_items", [
    { task_id: laptops, text: "List the laptops", done: true, position: 0 },
    { task_id: laptops, text: "Copy each person's files", done: false, position: 1 },
  ]);
  await s.add("task_milestones", [{ task_id: laptops, label: "First six replaced", due_date: s.day(6) }]);
  await s.put("task_collaborators", [{ task_id: laptops, user_id: sam }]);
  await s.put("task_comments", [{ task_id: wifi, author_id: robin, body: "The supplier expects them next week.", created_at: s.ago(1) }]);
  await s.put("task_dependencies", [{ task_id: laptops, depends_on_id: order }]);
  return [{ id: laptops, title: rows[0].title }, { id: wifi, title: rows[2].title }];
}

async function addHuddles(s: Sample, [robin, alex, kim]: number[], tasks: { id: number; title: string }[]): Promise<void> {
  const [last, coming] = await s.put("huddles", [
    { title: "Sample huddle 1", scheduled_for: s.day(-7), status: "ended", created_by_id: robin, created_at: s.ago(8) },
    { title: "Sample huddle 2", scheduled_for: s.today, status: "draft", created_by_id: robin, created_at: s.ago(0) },
  ]);
  await s.put("huddle_items", [
    { huddle_id: last, position: 0, source: "adhoc", task_id: null, title: "Leave over the coming weeks" },
    ...tasks.map((task, position) => ({ huddle_id: coming, position, source: "shortlist", task_id: task.id, title: task.title })),
    { huddle_id: coming, position: tasks.length, source: "adhoc", task_id: null, title: "Questions from the team" },
  ]);
  await s.put("huddle_minutes", [{
    huddle_id: last, created_at: s.ago(7), raw_transcript: "Two access points are on order. Kim follows up.",
    cleaned_minutes: "Two access points are on order.\nKim follows up with the supplier.",
  }]);
  await s.put("action_items", [
    { huddle_id: last, text: "Ask the supplier for a delivery date", assignee_id: kim },
    { huddle_id: last, text: "Share the list of laptops", assignee_id: alex },
  ]);
}

async function addLeave(s: Sample, [, alex, kim, sam]: number[]): Promise<void> {
  const leave = (user_id: number, leave_type: string, start: number, end: number) =>
    ({ user_id, leave_type, start_date: s.day(start), end_date: s.day(end) });
  await s.put("leave_entries", [leave(alex, "annual", -1, 1), leave(kim, "planned", 6, 10), leave(sam, "medical", -9, -8), leave(sam, "annual", 13, 14)]);
}

async function addRequests(s: Sample): Promise<void> {
  const request = (requester_name: string, summary: string, detail: string, status: string, days: number) =>
    ({ requester_name, requester_email: address(requester_name), location: "Sample office", summary, detail, status, created_at: s.ago(days) });
  await s.put("intake_requests", [
    request("Morgan Sample", "Two laptops for new joiners", "They start on Monday.", "new", 0.1),
    request("Jules Sample", "A larger monitor", "For drawings.", "new", 1),
    request("Charlie Sample", "A second phone", "", "declined", 6),
  ]);
}

async function addQuestions(s: Sample): Promise<void> {
  const asked = (question: string, matched: boolean, rating: number, days: number) => ({ question, matched, rating, created_at: s.ago(days) });
  await s.put("chat_questions", [
    asked("How do I reset my password?", true, 1, 2), asked("The VPN does not connect", true, 1, 4),
    asked("Can I borrow a projector?", false, 0, 5), asked("How do I scan to e-mail?", false, -1, 9),
  ]);
}
