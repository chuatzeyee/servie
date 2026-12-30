// The report of a closed period, which the summary picture and the weekly e-mail are made from too
// (backend/app/routes/ticket_reports.py). Its totals count every ticket, alerts and facilities included.
import values from "../../contract/values.json" with { type: "json" };
import { clock } from "../../shared/clock.ts";
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { ticketWords } from "../../shared/profile.ts";
import { type Settings, settings } from "../../shared/settings.ts";
import { strip } from "../../shared/text.ts";
import { cached } from "../../shared/ticket_cache.ts";
import { type Dataset, DATASETS, datasetBounds } from "../../shared/ticket_dates.ts";
import { comparison, deltaPct, parseDay, periodLabel, type Span } from "../../shared/ticket_periods.ts";
import { hiddenTopics, type TopicClass, topicClass } from "../../shared/ticket_topics.ts";
import { body, subject } from "./email.ts";
import { type Line, readFigures, UNASSIGNED } from "./figures.ts";
import { ranked } from "./ranked.ts";

const TOP_TOPICS = 6;
const teamOf = (line: Line) => line.team || UNASSIGNED;
const count = (lines: readonly Line[]) => lines.reduce((sum, line) => sum + line.n, 0);

export interface ReportQuery { span: Span; teams: string[]; label: string }

/** A missing side is where the data of both kinds ends. */
export async function readQuery(db: Db, q: { date_from: string; date_to: string; teams: string }): Promise<ReportQuery> {
  const from = parseDay(q.date_from, "date_from"), to = parseDay(q.date_to, "date_to");
  const teams = q.teams.split(",").map(strip).filter(Boolean);
  const label = periodLabel(from, to);
  if (from && to) {
    if (from > to) refuse(400, "date_from must not be after date_to");
    return { span: [from, to], teams, label };
  }
  const known = Object.values(await datasetBounds(db)).filter((b) => b.first);
  if (!known.length) refuse(404, "No tickets yet. Import an export from your ticket system first");
  const first = known.map((b) => b.first!).sort()[0], last = known.map((b) => b.last!).sort().at(-1)!;
  if (to) return { span: [first < to ? first : to, to], teams, label };
  return { span: from ? [from, last > from ? last : from] : [first, last], teams, label };
}

/** The six topics with the most tickets, alerts and facilities for comparison, and the rest added up. */
function section(dataset: Dataset, lines: readonly (Line & { cls: TopicClass })[], prev: number, s: Settings) {
  const words = ticketWords(s);
  const contextLabel = (line: Line) => words[line.topic === values.context_topics.alerts ? "alerts_context" : "facilities_context"];
  const top = ranked(lines.filter((line) => line.cls === "demand"), (line) => line.topic).slice(0, TOP_TOPICS);
  const shown = new Set(top.map((topic) => topic.label));
  const rest = lines.filter((line) => line.cls !== "context" && !shown.has(line.topic));
  return {
    dataset, label: s.dataset_labels[dataset], total: count(lines), prev, delta_pct: deltaPct(count(lines), prev),
    topics: top.map((topic) => ({ ...topic, teams: ranked(lines.filter((line) => line.topic === topic.label), teamOf) })),
    context: ranked(lines.filter((line) => line.cls === "context"), contextLabel),
    more_topics: new Set(rest.map((line) => line.topic)).size,
    more_tickets: count(rest),
  };
}

async function build(db: Db, { span, teams, label }: ReportQuery, s: Settings) {
  const prev = comparison(span, "prev", (await clock(db)).fyStartMonth)!;
  const f = await readFigures(db, span, prev, teams);
  const hidden = await hiddenTopics(db);
  const lines = f.lines.map((line) => ({ ...line, cls: topicClass(line.topic, hidden) }));
  const before = Object.values(f.before).reduce((sum, n) => sum + n, 0);
  const of = (dataset: Dataset) => lines.filter((line) => line.dataset === dataset);
  return {
    period: { date_from: span[0], date_to: span[1], label, prev_from: prev[0], prev_to: prev[1] },
    total: count(lines), prev_total: before, delta_pct: deltaPct(count(lines), before),
    datasets: DATASETS.filter((d) => of(d).length || f.before[d]).map((d) => section(d, of(d), f.before[d] ?? 0, s)),
    teams: ranked(lines, teamOf),
    email: { subject: subject(span, s), body: lines.length ? body(f, lines, s) : "" },
  };
}
export type Report = Awaited<ReturnType<typeof build>>;

export async function readReport(db: Db, q: ReportQuery): Promise<Report> {
  const s = await settings(db);
  // the names that are in its texts
  const names = [s.short_name, s.dataset_labels.interaction, s.dataset_labels.incident, s.weekly_label, s.weekly_recipient];
  return await cached(db, ["report", q, names], () => build(db, q, s));
}

/** For what cannot be made of nothing: the picture and the e-mail. */
export async function readTickets(db: Db, q: ReportQuery): Promise<Report> {
  const report = await readReport(db, q);
  if (!report.total) refuse(404, "No tickets in this period for the selected teams. Choose another period or more teams");
  return report;
}
