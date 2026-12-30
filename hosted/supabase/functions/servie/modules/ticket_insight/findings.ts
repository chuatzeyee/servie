// What stands out in a period, in words: at most five, the most important first
// (backend/app/ticket_insights.py, _findings).
import { commas, pctText } from "../../shared/python.ts";
import { deltaPct, fmtDay, shortSpan, spanDays, WEEK_DAYS, WEEKDAYS, wholeMonths } from "../../shared/ticket_periods.ts";
import type { Dataset } from "../../shared/ticket_dates.ts";
import { addDays, weekday } from "../../shared/time.ts";
import { fairWindows, type Period } from "./period.ts";
import { type Labelled, share, type Totals } from "./totals.ts";

const SEVERITY = {
  stale: "warn", normal: "notable", volume: "notable", riser: "notable", new: "notable", faller: "info", busiest_day: "info",
  concentration: "info", quality: "info",
};
export interface Finding { id: string; kind: keyof typeof SEVERITY; severity: string; text: string; filter: { topic: string } | null }

const NOUNS: Record<Dataset, string> = { interaction: "walk-up", incident: "incident" };
const MAX_FINDINGS = 5, MAX_RISERS = 2;
const VOLUME_MIN_PCT = 10, VOLUME_MIN_PREV = 20;
const MOVE_MIN = 3, MOVE_SHARE = 0.5, NEW_MIN = 3;
const BUSIEST_DAY_PCT = 30, CONCENTRATION_PCT = 25, QUALITY_PCT = 15;

const finding = (kind: Finding["kind"], text: string, topic = ""): Finding =>
  ({ id: topic ? `${kind}:${topic}` : kind, kind, severity: SEVERITY[kind], text, filter: topic ? { topic } : null });

/** Which uploads stop before the day that they should reach. */
export function stale(datasets: readonly Dataset[], through: Period["through"], accounted: Period["accounted"], expected: string | null): Finding[] {
  const withData = datasets.filter((d) => through[d]);
  if (!withData.length) {
    return [finding("stale", `No ${datasets.length === 1 ? NOUNS[datasets[0]] : "ticket"} data uploaded yet. Upload an export`)];
  }
  const late = withData.filter((d) => expected && accounted[d]! < expected);
  if (!late.length) return [];
  const parts = late.map((d) => `${NOUNS[d]} data after ${fmtDay(through[d]!, false)}`).join(" or ");
  return [finding("stale", `No ${parts}. Upload the latest export${late.length > 1 ? "s" : ""}`)];
}

interface Move { label: string; count: number; prev: number; delta: number }

/** The demand topics of two windows, in the order of their names. */
function moves(rows: readonly Labelled[], now: "cur" | "now", before: "prev" | "before"): Move[] {
  const found = new Map<string, Move>();
  for (const row of rows.filter((r) => r.shown && r.cls === "demand")) {
    const so = found.get(row.topic);
    const [count, prev] = [(so?.count ?? 0) + row[now].n, (so?.prev ?? 0) + row[before].n];
    found.set(row.topic, { label: row.topic, count, prev, delta: count - prev });
  }
  return [...found.values()].filter((m) => m.count || m.prev);
}

/** What the comparisons may say: the windows, and the one kind of source that both have. */
interface Fair { rows: readonly Labelled[]; days: readonly [string, string] | null; only: Dataset | null }

function fairOf(p: Period, rows: readonly Labelled[]): Fair | null {
  const windows = fairWindows(p);
  return windows && {
    rows: rows.filter((row) => (p.comparable as readonly string[]).includes(row.dataset)),
    days: p.cut === null ? null : windows.now,
    only: p.comparable.length === p.datasets.length ? null : p.comparable[0],
  };
}

const noun = (p: Period) => spanDays(p.span) === 7 ? "week" : wholeMonths(p.span) === 1 ? "month" : "period";
/** Less than a week is compared with the same weekdays a week earlier. */
const short = (p: Period) => p.compare === "prev" && spanDays(p.span) < WEEK_DAYS;

function against(p: Period, fair: Fair): string {
  if (short(p)) return "the same days last week";
  const other = p.compare === "prev" ? `the previous ${noun(p)}` : `the same ${noun(p)} last year`;
  return fair.days ? `the same days of ${other}` : other;
}

function normal({ normal: usual, total }: Totals): Finding[] {
  if (!usual || usual.status === "within") return [];
  return [finding("normal", `Volume ${usual.status} normal: ${commas(total)} tickets vs usual ${commas(usual.p10)}-${commas(usual.p90)}`)];
}

function volume(p: Period, fair: Fair | null): Finding[] {
  if (!fair || !p.prev) return [];
  const count = (window: "now" | "before") => fair.rows.reduce((sum, row) => sum + (row.shown ? row[window].n : 0), 0);
  const [now, before] = [count("now"), count("before")];
  const change = deltaPct(now, before);
  if (change === null || Math.abs(change) < VOLUME_MIN_PCT || before < VOLUME_MIN_PREV) return [];
  const subject = fair.only ? `${NOUNS[fair.only][0].toUpperCase()}${NOUNS[fair.only].slice(1)}s` : "Tickets";
  const where = fair.days ? ` over ${shortSpan(fair.days)} vs` : " on";
  return [finding("volume", `${subject} ${change > 0 ? "up" : "down"} ${pctText(Math.abs(change))}${where} ${against(p, fair)} (${commas(now)} vs ${commas(before)})`)];
}

/** The two topics that rose most, the largest new one and the one that fell most. */
function topics(p: Period, fair: Fair | null): Finding[] {
  if (!p.prevKnown || !fair) return [];
  const all = moves(fair.rows, "now", "before");
  const moved = (m: Move) => Math.abs(m.delta) >= Math.max(MOVE_MIN, MOVE_SHARE * m.prev);
  const over = (fair.only ? ` among ${NOUNS[fair.only]}s` : "") + (fair.days ? ` over ${shortSpan(fair.days)}` : "");
  const none = `none ${fair.days || short(p) ? "on" : "in"} ${against(p, fair)}`;
  return [
    ...all.filter((m) => m.prev && m.delta > 0 && moved(m)).sort((a, b) => b.delta - a.delta).slice(0, MAX_RISERS)
      .map((m) => finding("riser", `${m.label} rose to ${commas(m.count)} (+${commas(m.delta)})${over}`, m.label)),
    ...all.filter((m) => !m.prev && m.count >= NEW_MIN).sort((a, b) => b.count - a.count).slice(0, 1)
      .map((m) => finding("new", `${m.label}: ${commas(m.count)} tickets${over}, ${none}`, m.label)),
    ...all.filter((m) => m.delta < 0 && moved(m)).sort((a, b) => a.delta - b.delta).slice(0, 1)
      .map((m) => finding("faller", `${m.label} fell to ${commas(m.count)} (-${commas(-m.delta)})${over}`, m.label)),
  ];
}

function busiestDay(p: Period, series: readonly { key: string; total: number }[], total: number): Finding[] {
  const days = spanDays(p.span);
  if (p.cut !== null || p.grain !== "day" || days < 2 || !total) return [];  // shares of a cut period mislead
  const top = series.reduce((best, point) => point.total > best.total ? point : best);
  const part = share(top.total, total);
  if (part < BUSIEST_DAY_PCT) return [];
  const name = WEEKDAYS[weekday(top.key)] + (days <= 7 ? "" : ` ${fmtDay(top.key, false)}`);
  return [finding("busiest_day", `${name} carried ${pctText(part)} of the ${noun(p)}`)];
}

function mix(rows: readonly Labelled[], total: number, fallbackPct: number): Finding[] {
  const [top] = moves(rows, "cur", "prev").sort((a, b) => b.count - a.count);
  const part = top ? share(top.count, total) : 0;
  return [
    ...(top && total && part >= CONCENTRATION_PCT ? [finding("concentration", `${top.label} made up ${pctText(part)} of tickets`, top.label)] : []),
    ...(fallbackPct >= QUALITY_PCT ? [finding("quality", `${pctText(fallbackPct)} of tickets are labelled by category only. Review the rules`)] : []),
  ];
}

export function findingsOf(p: Period, today: string, rows: readonly Labelled[], totals: Totals, series: readonly { key: string; total: number }[], fallbackPct: number): Finding[] {
  const fair = fairOf(p, rows);
  const yesterday = addDays(today, -1);  // an export made today never covers today
  return [
    ...stale(p.datasets, p.through, p.accounted, p.span[1] < yesterday ? p.span[1] : yesterday),
    ...normal(totals),
    ...volume(p, fair),
    ...topics(p, fair),
    ...busiestDay(p, series, totals.total),
    ...mix(rows, totals.total, fallbackPct),
  ].slice(0, MAX_FINDINGS);
}
