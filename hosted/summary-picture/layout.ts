// What the summary picture says, before anything is drawn (backend/app/mobile_png.py, summary_layout).
// This folder needs no framework and nothing of the function: only what the endpoint
// GET /api/tickets/mobile-summary answers.

export interface Facet { label: string; count: number }
export interface Section {
  dataset: "interaction" | "incident"; label: string; total: number; delta_pct: number | null;
  topics: (Facet & { teams: Facet[] })[]; context: Facet[]; more_topics: number; more_tickets: number;
}
export interface Report {
  period: { date_from: string; date_to: string; label: string };
  total: number; delta_pct: number | null; datasets: Section[]; teams: Facet[];
}
/** The data of GET /api/tickets/mobile-summary. */
export interface Summary { report: Report; teams: string[]; short_name: string; file_name: string }

export interface Delta { text: string; up: boolean | null }
export interface Bar { label: string; count: number; pills: string[]; context: boolean }
export interface Layout {
  title: string;
  subtitle: string;
  kpis: { value: number; label: string; color: string; delta: Delta | null }[];
  sections: { title: string; tag: string; accent: string; total: number; rows: Bar[]; more: string }[];
  teams: string[];
  teams_note: string;
}

export const INK = "#0f172a";
const COLOURS = { interaction: "#008979", incident: "#97750d" };
const TAGS = { interaction: "Walk-ups", incident: "Incidents" };
const MAX_TEAM_PILLS = 4;
const COMPARISON = "for comparison only";
const DAY_MS = 86_400_000;

export const commas = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function compareWord({ date_from, date_to }: Report["period"]): string {
  const [from, to] = [new Date(`${date_from}T00:00:00Z`), new Date(`${date_to}T00:00:00Z`)];
  const next = new Date(to.getTime() + DAY_MS);
  if (from.getUTCDay() === 1 && next.getTime() - from.getTime() === 7 * DAY_MS) return "previous week";
  const months = (next.getUTCFullYear() - from.getUTCFullYear()) * 12 + next.getUTCMonth() - from.getUTCMonth();
  return from.getUTCDate() === 1 && next.getUTCDate() === 1 && months === 1 ? "previous month" : "previous period";
}

export function deltaOf(percent: number | null, compare: string): Delta | null {
  if (percent === null) return null;
  if (percent === 0) return { text: `No change vs ${compare}`, up: null };
  const [whole, tenth] = String(Math.abs(percent)).split(".");  // one decimal at most: the report has rounded it
  return { text: `${percent > 0 ? "+" : "-"}${commas(Number(whole))}${tenth ? `.${tenth}` : ""}% vs ${compare}`, up: percent > 0 };
}

const named = ({ label, count }: Facet) => `${label} ${commas(count)}`;

function teamPills(teams: Facet[]): string[] {
  const more = teams.length - MAX_TEAM_PILLS;
  return [...teams.slice(0, MAX_TEAM_PILLS).map(named), ...(more > 0 ? [`plus ${more} more`] : [])];
}

const sectionOf = (s: Section): Layout["sections"][number] => ({
  title: `${s.label} (${commas(s.total)})`, tag: TAGS[s.dataset], accent: COLOURS[s.dataset], total: s.total,
  rows: [
    ...s.topics.map(({ label, count, teams }) => ({ label, count, pills: teamPills(teams), context: false })),
    ...s.context.map(({ label, count }) => ({ label, count, pills: [COMPARISON], context: true })),
  ],
  more: s.more_tickets ? `plus ${commas(s.more_tickets)} more across ${commas(s.more_topics)} smaller ${s.more_topics === 1 ? "topic" : "topics"}` : "",
});

/** Every figure counts every ticket, alerts and facilities included, so that they add up. */
export function layoutOf({ report, teams, short_name }: Summary): Layout {
  const compare = compareWord(report.period);
  const context = report.datasets.flatMap((s) => s.context).reduce((sum, c) => sum + c.count, 0);
  return {
    title: `${short_name} Ticket Summary`,
    subtitle: `${report.period.label}, ${commas(report.total)} tickets${teams.length ? `, teams: ${[...teams].sort().join(", ")}` : ""}`,
    kpis: [
      { value: report.total, label: "Tickets", color: INK, delta: deltaOf(report.delta_pct, compare) },
      ...report.datasets.map((s) => ({ value: s.total, label: s.label, color: COLOURS[s.dataset], delta: deltaOf(s.delta_pct, compare) })),
    ],
    sections: report.datasets.filter((s) => s.total).map(sectionOf),
    teams: report.teams.map(named),
    teams_note: context ? `Includes the ${commas(context)} alerts and facilities tickets shown for comparison` : "",
  };
}
