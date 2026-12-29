// Test fixtures for the Present deck specs. Not imported by application code.
import { Finding, Heatmap, Insight, Period, RankRow, SeriesPoint, Totals } from '../models';
import { makeInsight } from '../brief/testing';

export function rankRow(label: string, count: number, extra: Partial<RankRow> = {}): RankRow {
  return {
    label,
    count,
    prev: count - 2,
    delta: 2,
    delta_pct: 20,
    issues: count - 1,
    enquiries: 1,
    share: 10,
    cls: 'demand',
    new: false,
    ...extra,
  };
}

export function point(key: string, label: string, total: number, extra: Partial<SeriesPoint> = {}): SeriesPoint {
  return {
    key,
    label,
    total,
    issues: total,
    enquiries: 0,
    prev: null,
    partial: false,
    gap: false,
    median_resolution_hours: null,
    ...extra,
  };
}

export function finding(id: string, text: string, extra: Partial<Finding> = {}): Finding {
  return { id, kind: 'riser', severity: 'notable', text, filter: null, ...extra };
}

function totals(total: number, walkups: number): Totals {
  return {
    total,
    issues: total - 21,
    enquiries: 21,
    by_dataset: { interaction: walkups, incident: total - walkups },
    by_class: { demand: total - 9, fallback: 9, context: 0 },
    hidden: 0,
    open: 3,
  };
}

/** An empty 7 x 24 heatmap with the given cells set. */
export function heatmap(cells: [day: number, hour: number, count: number][] = []): Heatmap {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const filled = cells.reduce(
    (g, [d, h, n]) => g.map((row, i) => (i === d ? row.map((v, j) => (j === h ? n : v)) : row)),
    grid,
  );
  return { cells: filled, max: Math.max(0, ...filled.flat()) };
}

export function period(extra: Partial<Period> = {}): Period {
  return {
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
    ...extra,
  };
}

/** A week of 150 tickets with every slide's data present. */
export function insight(extra: Partial<Insight> = {}): Insight {
  return {
    period: period(),
    totals: {
      ...totals(150, 50),
      prev: totals(160, 60),
      prev_from: '2026-06-29',
      prev_to: '2026-07-05',
      delta: { total: -10, issues: -10, enquiries: 0 },
      delta_pct: { total: -6, issues: -7, enquiries: 0 },
      normal: { p10: 100, median: 150, p90: 200, status: 'within', weeks: 26 },
      compared: 150,
      compared_to: null,
    },
    series: [
      point('2026-07-06', 'Mon 6', 30, { prev: 38 }),
      point('2026-07-07', 'Tue 7', 25, { prev: 20 }),
      point('2026-07-08', 'Wed 8', 22, { prev: 30 }),
    ],
    spark: [
      { key: '2026-06-29', total: 160, issues: 140, enquiries: 20 },
      { key: '2026-07-06', total: 150, issues: 130, enquiries: 20 },
    ],
    topics: [rankRow('Email Issue', 11, { share: 7.5 }), rankRow('Authenticator or MFA', 10)],
    families: [rankRow('Accounts & Access', 38)],
    applications: [rankRow('Excel', 8, { share: 5.4 })],
    teams: [rankRow('IT', 90, { share: 60 }), rankRow('Desk', 60)],
    departments: [],
    priorities: [],
    topic_series: [],
    heatmap: heatmap([
      [0, 9, 6],
      [0, 10, 30],
      [2, 14, 4],
    ]),
    resolution: {
      count: 60,
      median_hours: 16.5,
      p90_hours: 96,
      within: { '1d': 65, '3d': 85, '5d': 95 },
      by_priority: [{ label: '4 - Low', count: 50, median_hours: 16.5 }],
      by_topic: [],
    },
    repeat: { share: 0, tickets: 0, callers: 0 },
    findings: [
      finding('riser:Authenticator or MFA', 'Authenticator or MFA rose to 10 (+4)', { filter: { topic: 'Authenticator or MFA' } }),
      finding('faller:Software', 'Software fell to 7 (-17)', { kind: 'faller', severity: 'info' }),
    ],
    quality: { fallback: 9, fallback_pct: 6.1, context: 0, ai_labelled: 0, manual: 0, unclassified: 0 },
    service: makeInsight().service,
    ...extra,
  };
}
