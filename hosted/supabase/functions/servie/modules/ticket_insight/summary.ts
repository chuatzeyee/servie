// The summary of a period that is written without any AI: a headline, three facts and what stands out
// (backend/app/routes/ticket_insight.py, local_summary).
import { commas, fixed, pctText } from "../../shared/python.ts";
import { fmtDay, WEEK_DAYS, WEEKDAYS } from "../../shared/ticket_periods.ts";
import { weekday } from "../../shared/time.ts";
import type { Insight } from "./insight.ts";

const TOPICS = 3, FINDINGS = 3;
const RESTATED = ["volume", "busiest_day"];  // the summary's own lines say these
const HOURS_PER_DAY = 24;

const dayText = (day: string) => `${WEEKDAYS[weekday(day)].slice(0, 3)} ${fmtDay(day, false)}`;

function versus({ compare, days }: Insight["period"], cut: string | null): string {
  if (compare !== "yoy" && days < WEEK_DAYS) return "the same days last week";
  const base = compare === "yoy" ? "the same period last year" : days === WEEK_DAYS ? "the previous week" : "the previous period";
  return cut ? `the same days of ${base}` : base;
}

function change({ totals, period }: Insight, cut: string | null): string {
  if (!totals.prev) return cut && period.compare !== "none" ? ", so there is no fair comparison" : "";
  // tickets after the cut (another kind reaches further) are in the total and not in the change
  const now = totals.compared !== totals.total ? `${commas(totals.compared!)} vs ` : "";
  const against = `${versus(period, cut)} (${now}${commas(totals.prev.total)})`;
  const percent = totals.delta_pct.total;
  if (percent === null) return `, against ${against}`;
  return `, ${percent > 0 ? "up" : percent < 0 ? "down" : "level"}${percent ? ` ${pctText(Math.abs(percent))}` : ""} on ${against}`;
}

function headline(data: Insight, cut: string | null): string {
  const { period, totals } = data;
  const { total, issues, enquiries } = totals;
  const through = cut && (cut >= period.date_from ? `the data runs through ${dayText(cut)}` : "no complete day is uploaded yet");
  const mix = total ? ` Issues ${pctText(100 * issues / total)}, enquiries ${pctText(100 * enquiries / total)}.` : "";
  return `**${period.label}**: ${commas(total)} ticket${total === 1 ? "" : "s"}${through ? ` so far (${through})` : ""}${change(data, cut)}.${mix}`;
}

function leftOut({ hidden, by_class }: Insight["totals"]): string {
  const count = hidden || by_class.context;
  if (!count) return "";
  const noun = count === 1 ? "monitoring alert or facilities ticket" : "monitoring alerts and facilities tickets";
  return hidden ? ` ${commas(count)} ${noun} ${count === 1 ? "is" : "are"} left out.` : ` Includes ${commas(count)} ${noun}.`;
}

function peak({ series, period }: Insight): string[] {
  if (series.length < 2) return [];
  const top = series.reduce((best, point) => point.total > best.total ? point : best);  // of equals, the first
  if (!top.total) return [];
  const when = period.granularity === "day" ? dayText(top.key) : period.granularity === "week" ? `week of ${top.label}` : top.label;
  return [`Busiest ${period.granularity}: ${when}, ${commas(top.total)} tickets`];
}

const hoursText = (hours: number) => hours < 2 * HOURS_PER_DAY ? `${hours} h` : `${fixed(hours / HOURS_PER_DAY, 1)} days`;

export function summary(data: Insight, cut: string | null): string {
  const topics = data.topics.slice(0, TOPICS).map((row) => `${row.label} ${commas(row.count)}`);
  const facts = [
    ...peak(data),
    ...(topics.length ? [`Top topics: ${topics.join(", ")}`] : []),
    ...(data.resolution ? [`Median time to resolve ${hoursText(data.resolution.median_hours)}, ${pctText(data.resolution.within["1d"])} within a day`] : []),
  ];
  const worth = data.findings.filter((f) => !RESTATED.includes(f.kind)).slice(0, FINDINGS);
  return [
    headline(data, cut) + leftOut(data.totals), "", ...facts.map((fact) => `- ${fact}`),
    ...(worth.length ? ["", "Worth a look:", ...worth.map((f) => `- ${f.text}`)] : []),
  ].join("\n");
}
