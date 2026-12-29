// Test fixtures for the Brief view specs. Not imported by application code.
import { Insight, RankRow, SeriesPoint, Totals } from '../models';

function totals(total: number, issues: number, walkups: number): Totals {
  return {
    total,
    issues,
    enquiries: total - issues,
    by_dataset: { interaction: walkups, incident: total - walkups },
    by_class: { demand: total - 12, fallback: 4, context: 8 },
    hidden: 0,
    open: 3,
  };
}

export function rank(label: string, count: number, extra: Partial<RankRow> = {}): RankRow {
  return {
    label,
    count,
    prev: count - 2,
    delta: 2,
    delta_pct: 10,
    issues: count,
    enquiries: 0,
    share: 10,
    cls: 'demand',
    new: false,
    ...extra,
  };
}

function day(key: string, label: string, total: number): SeriesPoint {
  return {
    key,
    label,
    total,
    issues: total - 2,
    enquiries: 2,
    prev: total - 1,
    partial: false,
    gap: false,
    median_resolution_hours: null,
  };
}

/** One full Mon to Sun week (6-12 Jul 2026), scope All, both datasets covered. */
export function makeInsight(over: Partial<Insight> = {}): Insight {
  return {
    period: {
      date_from: '2026-07-06',
      date_to: '2026-07-12',
      label: 'Week 28, 6-12 Jul 2026',
      days: 7,
      granularity: 'day',
      compare: 'prev',
      prev_from: '2026-06-29',
      prev_to: '2026-07-05',
      data_through: { interaction: '2026-07-12', incident: '2026-07-13' },
      partial: false,
      gaps: [],
    },
    totals: {
      ...totals(100, 64, 40),
      prev: totals(80, 50, 30),
      prev_from: '2026-06-29',
      prev_to: '2026-07-05',
      delta: { total: 20, issues: 14, enquiries: 6 },
      delta_pct: { total: 25, issues: 28, enquiries: 20 },
      normal: { p10: 66, median: 90, p90: 122, status: 'within', weeks: 26 },
      compared: 100,
      compared_to: null,
    },
    series: [
      day('2026-07-06', 'Mon 6', 30),
      day('2026-07-07', 'Tue 7', 20),
      day('2026-07-08', 'Wed 8', 15),
      day('2026-07-09', 'Thu 9', 15),
      day('2026-07-10', 'Fri 10', 10),
      day('2026-07-11', 'Sat 11', 5),
      day('2026-07-12', 'Sun 12', 5),
    ],
    spark: [70, 80, 75, 90, 85, 60, 80, 100].map((t, i) => ({ key: `w${i}`, total: t, issues: t - 30, enquiries: 30 })),
    topics: [rank('Printer Issue', 20), rank('Password Reset', 12, { new: true })],
    families: [rank('Hardware & Devices', 30)],
    applications: [rank('Outlook', 9)],
    teams: [rank('Front Desk', 40), rank('Service Desk', 60)],
    departments: [rank('Finance', 7)],
    priorities: [],
    topic_series: [],
    heatmap: { cells: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)), max: 0 },
    resolution: {
      count: 50,
      median_hours: 26.46,
      p90_hours: 98.2,
      within: { '1d': 42, '3d': 80, '5d': 91.5 },
      by_priority: [
        { label: '2 - High', count: 10, median_hours: 6 },
        { label: '4 - Low', count: 40, median_hours: 30 },
      ],
      by_topic: [],
    },
    repeat: { share: 0, tickets: 0, callers: 0 },
    findings: [
      { id: 'f1', kind: 'volume', severity: 'notable', text: 'Tickets up 25% on the previous week (100 vs 80)', filter: null },
      { id: 'f2', kind: 'riser', severity: 'notable', text: 'Printer Issue rose to 20 (+6)', filter: { topic: 'Printer Issue' } },
    ],
    quality: { fallback: 4, fallback_pct: 4, context: 8, ai_labelled: 0, manual: 0, unclassified: 0 },
    service: {
      walkups_helped: { pct: 92, prev_pct: 86, count: 40 },
      resolved_3d: { pct: 80, prev_pct: 75, count: 50, untimed: 0 },
      csat: { pct: 88, prev_pct: 84, responses: 25, prev_responses: 20, questions: [] },
      series: ['2026-07-06', '2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10', '2026-07-11', '2026-07-12'].map((key) => ({
        key, walkups_helped_pct: 90, resolved_3d_pct: 80, csat_pct: null, csat_responses: 0,
      })),
    },
    ...over,
  };
}
