// The figures of a period as plain text, for an AI service to write from
// (backend/app/routes/ticket_insight.py, build_digest). It holds counts and labels, no ticket.
import { commas, fixed, float, pctText } from "../../shared/python.ts";
import { WEEKDAYS } from "../../shared/ticket_periods.ts";
import { FALLBACK_APP } from "../../shared/ticket_topics.ts";
import type { Insight } from "./insight.ts";
import { sum } from "./totals.ts";

const TOP = 10, BUSIEST_DAYS = 5, SPIKE_FACTOR = 1.5;

function comparison({ totals }: Insight): string[] {
  if (!totals.prev) return [];
  const percent = totals.delta_pct.total;
  const part = totals.compared !== totals.total ? `, against ${commas(totals.compared!)} of this period's through ${totals.compared_to ?? "None"}` : "";
  const change = percent === null ? "" : ` (change ${percent < 0 ? "-" : "+"}${fixed(Math.abs(percent), 1)}%)`;
  return [`Comparison period ${totals.prev_from} to ${totals.prev_to}: ${commas(totals.prev.total)} tickets${part}${change}`];
}

function classes({ by_class, hidden }: Insight["totals"]): string {
  const fallback = `generic or category fallback labels: ${commas(by_class.fallback)}`;
  return hidden
    ? `Monitoring alerts/facilities left out of every figure below: ${commas(hidden)}. Of the total, ${fallback}`
    : `Of which monitoring alerts/facilities (not IT demand): ${commas(by_class.context)}; ${fallback}`;
}

function cutNote(cut: string | null, from: string): string[] {
  if (!cut) return [];
  return [cut < from
    ? "Note: no complete day of this period has been uploaded yet, so the key findings draw no comparison."
    : `Note: the uploaded data runs only through ${cut}, so the period is incomplete; the change figures and key findings compare the same days only.`];
}

const points = (rows: readonly { key: string; total: number }[]) => rows.map((p) => `- ${p.key}: ${commas(p.total)}`);

function peaks({ series, period, totals }: Insight): string[] {
  const grain = period.granularity;
  if (grain === "day") {
    return [`\nBusiest ${BUSIEST_DAYS} days:`, ...points([...series].sort((a, b) => b.total - a.total).filter((p) => p.total).slice(0, BUSIEST_DAYS))];
  }
  const average = totals.total / Math.max(series.length, 1);
  const high = series.filter((p) => p.total > SPIKE_FACTOR * average);
  return high.length ? [`\n${grain[0].toUpperCase()}${grain.slice(1)}s well above average (${fixed(average, 0)}/${grain}):`, ...points(high)] : [];
}

function resolution({ resolution: r }: Insight): string[] {
  if (!r) return [];
  return [
    "\nTime to resolve:",
    `- ${commas(r.count)} resolved tickets; median ${float(r.median_hours)} h, 90th percentile ${float(r.p90_hours)} h`,
    `- within 1 day ${float(r.within["1d"])}%, 3 days ${float(r.within["3d"])}%, 5 days ${float(r.within["5d"])}%`,
  ];
}

export function digest(data: Insight, source: string, cut: string | null): string {
  const { period, totals } = data;
  const ranked = (title: string, rows: readonly { label: string; count: number }[]) =>
    [`\n${title}:`, ...rows.slice(0, TOP).map((r) => `- ${r.label}: ${commas(r.count)}`)];
  const weekdays = data.heatmap.cells.map((hours, day) => ({ key: WEEKDAYS[day], total: sum(hours, (n) => n) }));
  return [
    `Source: ${source}`,
    `Period: ${period.label} (${period.date_from} to ${period.date_to})`,
    `Total tickets: ${commas(totals.total)}`,
    `Issues: ${commas(totals.issues)} (${pctText(100 * totals.issues / totals.total)}), Enquiries: ${commas(totals.enquiries)} (${pctText(100 * totals.enquiries / totals.total)})`,
    ...comparison(data), classes(totals), ...cutNote(cut, period.date_from),
    ...(data.findings.length ? ["\nKey findings:", ...data.findings.map((f) => `- ${f.text}`)] : []),
    ...ranked(`Top ${TOP} topics`, data.topics),
    ...ranked(`Top ${TOP} applications (named)`, data.applications.filter((r) => r.label !== FALLBACK_APP)),
    `\nTickets per ${period.granularity}:`, ...points(data.series), ...peaks(data),
    "\nBy weekday:", ...points(weekdays.filter((d) => d.total)),
    ...resolution(data),
  ].join("\n");
}
