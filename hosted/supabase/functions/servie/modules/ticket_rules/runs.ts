// What looks at every ticket with the rules: labelling them again, which rule decided how many, and what a new
// rule would change (backend/app/routes/ticket_rules.py). A request has two seconds of processor time, so
// each of these stops in time and says where to go on.
import { clock } from "../../shared/clock.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { oneAtATime } from "../../shared/lists.ts";
import { byText } from "../../shared/python.ts";
import { sql } from "../../shared/sql.ts";
import { addDays, localIso } from "../../shared/time.ts";
import { cut } from "../ticket_import/cells.ts";
import { teamOf } from "../ticket_import/prepare.ts";
import { EVERY, live, PRESERVED } from "../tickets/store.ts";
import type { RulePreviewIn } from "../../contract/types.ts";
import { type Compiled, compileRules, enabledRules, explain, type Rule, ruleText, type Said } from "./classify.ts";
import { type Pattern } from "./pattern/pattern.ts";

/** Milliseconds of work in one request, besides what reading the rows takes, and the rows that are read at a
 * time. A worker may have used up most of its two seconds on the requests before. */
const MOST_MS = 200, AT_ONCE = 1_000;
const MOST_MOVES = 10, MOST_SAMPLES = 8, SAMPLE_TEXT = 200;

type Ticket = Said & { id: number; kind: string; topic: string; application: string; label_source: string };
type Moves = Record<string, number>;

/** Counts the time of the work itself, not of waiting for the database. */
class Stint {
  private spent = 0;

  /** Does the work for each row until the time is up, and says how many it got through: at least one. */
  through<T>(rows: readonly T[], work: (row: T) => void): number {
    const begun = performance.now();
    let done = 0;
    while (done < rows.length && (done === 0 || this.spent + performance.now() - begun < MOST_MS)) {
      work(rows[done]);
      done += 1;
    }
    this.spent += performance.now() - begun;
    return done;
  }

  get over(): boolean {
    return this.spent >= MOST_MS;
  }
}

const moved = (from: string, to: string) => JSON.stringify([from, to]);

function topMoves(moves: Moves): { from: string; to: string; count: number }[] {
  return Object.entries(moves).map(([key, count]) => ({ pair: JSON.parse(key) as [string, string], count }))
    .sort((a, b) => b.count - a.count || byText(a.pair[0], b.pair[0]) || byText(a.pair[1], b.pair[1]))
    .slice(0, MOST_MOVES).map(({ pair: [from, to], count }) => ({ from, to, count }));
}

// ---------- labelling again ----------

interface Tally {
  reclassified: number;
  changed: number;
  preserved: number;
  moves: Moves;
}

const printOf = async (rules: readonly Rule[]): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(rules)))), (b) => b.toString(16).padStart(2, "0")).join("");

/** Goes on with the run over all tickets, or begins one. `left` is how many tickets it has not looked at yet. */
export async function reclassify(db: Db) {
  await oneAtATime(db, "reclassify tickets");
  const rules = await enabledRules(db), print = await printOf(rules), compiled = compileRules(rules);
  const before = await db.one<{ after_id: number; tally: Tally }>(sql`select after_id, tally from ticket_reclassifying
    where rules = ${print} and touched_at > clock_timestamp() - interval '10 minutes'`);
  const tally: Tally = before?.tally ?? { reclassified: 0, changed: 0, preserved: 0, moves: {} };
  let after = before?.after_id ?? 0;
  for (const stint = new Stint(); !stint.over;) {
    const changes: Labels[] = [];
    const rows = await db.all<Ticket & { assignment_group: string; team: string }>(sql`
      select id, description, incident_type, category, subcategory, assignment_group, team, kind, topic, application, label_source
      from ticket_rows where id > ${after} order by id limit ${AT_ONCE}`);
    const done = stint.through(rows, (row) => changes.push(...again(row, compiled, tally)));
    if (changes.length) {
      await db.run(sql`
        update ticket_rows r set team = c.team, kind = c.kind, topic = c.topic, application = c.application
        from json_to_recordset(${JSON.stringify(changes)}::json) c(id int, team text, kind text, topic text, application text) where r.id = c.id`);
    }
    if (done === rows.length && rows.length < AT_ONCE) {
      await db.run(sql`delete from ticket_reclassifying`);
      return { ...tally, moves: topMoves(tally.moves), left: 0 };
    }
    after = rows[done - 1].id;
  }
  await db.run(sql`insert into ticket_reclassifying (rules, after_id, tally) values (${print}, ${after}, ${JSON.stringify(tally)})
    on conflict (org_id) do update set rules = excluded.rules, after_id = excluded.after_id, tally = excluded.tally, touched_at = clock_timestamp()`);
  return { ...tally, moves: topMoves(tally.moves), left: (await db.value<number>(sql`select count(*) from ticket_rows where id > ${after}`))! };
}

type Labels = { id: number; team: string; kind: string; topic: string; application: string };

/** The ticket's new labels, when there is anything new. */
function again(row: Ticket & { assignment_group: string; team: string }, compiled: Compiled, tally: Tally): Labels[] {
  const now = { id: row.id, team: teamOf(row.assignment_group), kind: row.kind, topic: row.topic, application: row.application };
  if (PRESERVED.includes(row.label_source)) {
    tally.preserved += 1;
  } else {
    const found = explain(row, compiled);
    [now.kind, now.topic, now.application] = [found.kind.value, found.topic.value, found.application.value];
    tally.reclassified += 1;
    if (now.kind !== row.kind || now.topic !== row.topic || now.application !== row.application) tally.changed += 1;
    if (now.topic !== row.topic) tally.moves[moved(row.topic, now.topic)] = (tally.moves[moved(row.topic, now.topic)] ?? 0) + 1;
  }
  return now.team !== row.team || now.kind !== row.kind || now.topic !== row.topic || now.application !== row.application ? [now] : [];
}

// ---------- which rule decided ----------

const since = async (db: Db, days: number) => ({ ...EVERY, date_from: addDays((await clock(db)).today, -days) });

/** For each rule the tickets of the last days whose label it decides, behind the ticket `after`. `next` is where to
 * go on, or null; the counts of the parts are added up. */
export async function hits(db: Db, days: number, after: number) {
  const compiled = compileRules(await enabledRules(db)), found = new Map<number, number>();
  const period = await since(db, days);
  // the numbers once: which rows count is the same for every part of them
  const ids = await db.values<number>(sql`select r.id ${live(period, [sql`r.id > ${after}`])} order by r.id`);
  let looked = 0;
  for (const stint = new Stint(); looked < ids.length && !stint.over;) {
    const rows = await db.all<Said>(sql`select description, incident_type, category, subcategory from ticket_rows
      where id = any(${ids.slice(looked, looked + AT_ONCE)}::int[]) order by id`);
    looked += stint.through(rows, (row) => {
      const { topic, application } = explain(row, compiled);
      for (const id of new Set([topic.rule?.id, application.rule?.id])) if (id != null) found.set(id, (found.get(id) ?? 0) + 1);
    });
  }
  const next = looked < ids.length ? ids[looked - 1] : null;
  const rules = await db.values<number>(sql`select id from ticket_rules order by id`);
  return { counts: Object.fromEntries(rules.map((id) => [id, found.get(id) ?? 0])), next };
}

// ---------- what a rule would change ----------

export const tooSlow = (pattern: string): never =>
  refuse(422, `This pattern takes too long to check: ${pattern}. Avoid a repeat inside another repeat, as in (a+)+.`);

interface Change {
  row: Ticket & { number: string; opened: string };
  from: string;
  to: string;
}

/** `scanned` says how many tickets it looked at: of a large organisation only the newest. `left` are the others. */
export async function preview(db: Db, rule: RulePreviewIn, days: number) {
  if (rule.rule_id !== null && await db.value(sql`select 1 from ticket_rules where id = ${rule.rule_id}`) === undefined) refuse(404, "Rule not found");
  const now = await enabledRules(db);
  const proposed: Rule = { id: rule.rule_id, kind: rule.kind, pattern: rule.pattern, label: rule.label, priority: rule.priority };
  const compiled = compileRules([...now.filter((one) => one.id !== rule.rule_id), ...(rule.enabled ? [proposed] : [])]);
  const single = (one: Rule): Pattern => Object.values(compileRules([one])).flat()[0][0];
  const candidate = single(proposed), replaced = now.filter((one) => one.id === rule.rule_id).map(single);
  const changed: Change[] = [], same: Change[] = [], moves: Moves = {};
  let matches = 0, changes = 0, scanned = 0;
  // the newest first, as many as there is time for
  const ids = await db.values<number>(sql`select r.id ${live(await since(db, days))} order by r.opened desc, r.id`);
  for (const stint = new Stint(); scanned < ids.length && !stint.over;) {
    const rows = await db.all<Change["row"]>(sql`
      select r.id, r.number, r.opened, r.description, r.incident_type, r.category, r.subcategory, r.topic, r.application, r.label_source
      from unnest(${ids.slice(scanned, scanned + AT_ONCE)}::int[]) with ordinality o(row_id, place) join ticket_rows r on r.id = o.row_id order by o.place`);
    scanned += stint.through(rows, (row) => {
      const text = ruleText(row.description), hit = candidate.isIn(text);
      if (candidate.stopped) tooSlow(rule.pattern);
      matches += hit ? 1 : 0;
      // only a ticket that the new pattern is in, or the one it replaces, can get another label
      if (!hit && !replaced.some((pattern) => pattern.isIn(text))) return;
      const from = rule.kind === "topic" ? row.topic : row.application;
      const label = PRESERVED.includes(row.label_source) ? undefined : explain(row, compiled, text);
      const to = label ? (rule.kind === "topic" ? label.topic : label.application).value : from;
      if (from !== to) {
        if (changed.length < MOST_SAMPLES) changed.push({ row, from, to });
        changes += 1;
        moves[moved(from, to)] = (moves[moved(from, to)] ?? 0) + 1;
      } else if (hit && same.length < MOST_SAMPLES) same.push({ row, from, to });
    });
  }
  const samples = [...changed, ...same].slice(0, MOST_SAMPLES).map(({ row, from, to }) =>
    ({ number: row.number, opened: localIso(row.opened), description: cut(row.description, SAMPLE_TEXT), from, to }));
  return { found: { scanned, matches, changes, moves: topMoves(moves), samples }, left: ids.length - scanned };
}
