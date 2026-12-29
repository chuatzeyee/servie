// The weekly e-mail about the service load (backend/app/weekly_email.py). It names teams, never people.
import values from "../../contract/values.json" with { type: "json" };
import { roundEven } from "../../shared/python.ts";
import type { Settings } from "../../shared/settings.ts";
import { fmtDay, type Span, WEEKDAYS } from "../../shared/ticket_periods.ts";
import type { TopicClass } from "../../shared/ticket_topics.ts";
import type { Figures, Line } from "./figures.ts";
import { ranked } from "./ranked.ts";

const ACCESS = /token|account|authenticator|mfa|password/iu;
/** Too general to be called a problem. */
const GENERIC = ["Software or Application Issue", "Hardware Issue", "Email Issue", "Account or Password", "Network Connectivity", "Printer Issue"];
const COUNT_WORDS = ["", "One", "Two", "Three"];

type Classed = Line & { cls: TopicClass };
type Say = (key: keyof typeof values.weekly_email, numbers?: Record<string, number>) => string;

const count = (lines: readonly Line[]) => lines.reduce((sum, line) => sum + line.n, 0);
const pct = (part: number, whole: number) => whole ? roundEven(100 * part / whole) : 0;
/** "01 Jun 2026" or "01 Jun". */
const dated = (day: string, withYear: boolean) => fmtDay(day, withYear).padStart(withYear ? 11 : 6, "0");

export function subject([from, to]: Span, s: Settings): string {
  const start = from.slice(0, 7) === to.slice(0, 7) ? from.slice(8) : dated(from, from.slice(0, 4) !== to.slice(0, 4));
  return `${s.weekly_label}, ${start} to ${dated(to, true)}`;
}

/** The wording with the organisation's own names and the numbers in it. */
function wording(s: Settings): Say {
  const names: Record<string, string | number> = { ...s.dataset_labels, team: s.short_name };
  return (key, numbers = {}) => values.weekly_email[key].replace(/\{(\w+)\}/g, (_, name) => String(numbers[name] ?? names[name]));
}

function volumes(walkups: number, incidents: number, busiest: Figures["busiest"], say: Say): string {
  const parts = [...(walkups ? [say("walkups", { n: walkups })] : []), ...(incidents ? [say("incidents", { n: incidents })] : [])];
  const day = busiest ? ` ${pct(busiest.n, walkups + incidents)}% of the requests were received on ${WEEKDAYS[busiest.weekday - 1]} alone.` : "";
  return `Volumes: ${parts.join(" + ")}.${day}`;
}

function walkupLines(lines: readonly Classed[], days: number, say: Say): string[] {
  const total = count(lines);
  const [top] = ranked(lines.filter((line) => line.topic && line.cls === "demand"), (line) => line.topic);
  return [
    say("access", { pct: pct(count(lines.filter((line) => ACCESS.test(line.topic))), total) }),
    ...(top ? [`${top.label} alone was ${top.count} visits (${pct(top.count, total)}%, ${roundEven(top.count / Math.max(days, 1))}/day).`] : []),
  ];
}

function incidentLines(lines: readonly Classed[], say: Say, team: string): string[] {
  const [total, own] = [count(lines), lines.filter((line) => line.cls !== "context")];
  const [asked, ours] = [count(own), count(own.filter((line) => line.team === team))];
  const resolved = say("resolved", { total: asked, n: ours, pct: pct(ours, asked) });
  const clusters = ranked(own.filter((line) => line.topic && line.cls === "demand" && !GENERIC.includes(line.topic)), (line) => line.topic).slice(0, 3);
  const solvers = (topic: string) =>
    ranked(own.filter((line) => line.topic === topic && line.team), (line) => line.team).slice(0, 2).map((t) => t.label).join(" & ");
  return [
    ...(asked < total ? [say("own", { total, n: asked })] : []),
    ...(resolved ? [resolved] : []),
    ...(clusters.length ? [`${COUNT_WORDS[clusters.length]} problem ${clusters.length > 1 ? "clusters" : "cluster"} identified:`] : []),
    ...clusters.map(({ label, count: n }, at) => {
      const end = at === clusters.length - 1 ? "." : at === clusters.length - 2 ? "; and" : ";";
      return `${label} (${n} ${n === 1 ? "ticket" : "tickets"}, resolved by ${solvers(label)})${end}`;
    }),
  ];
}

export function body(f: Figures, lines: readonly Classed[], s: Settings): string {
  const say = wording(s);
  const [walkups, incidents] = (["interaction", "incident"] as const).map((dataset) => lines.filter((line) => line.dataset === dataset));
  const closing = say("closing");
  return [
    `${s.weekly_recipient || "Hello"},`, "", say("opening"), "",
    volumes(count(walkups), count(incidents), f.busiest, say), "",
    "Request breakdown:",
    ...(walkups.length ? walkupLines(walkups, f.walkup_days, say) : []),
    ...(incidents.length ? incidentLines(incidents, say, s.short_name) : []),
    ...(closing ? [closing] : []), "", "Thanks",
  ].join("\n");
}
