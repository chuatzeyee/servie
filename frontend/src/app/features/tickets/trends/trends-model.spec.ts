import { makeInsight } from '../brief/testing';
import { InsightQuery, SeriesPoint, Sources } from '../models';
import {
  channelNote,
  channelSplit,
  channelStatusOf,
  completeWindow,
  coverageOf,
  emptyRanges,
  isShortRange,
  incompleteNote,
  issueShare,
  mixNote,
  quickRanges,
  rollingMean,
  scopeSpan,
  splitIncomplete,
  topicTrends,
  trendBadge,
  volumeLines,
  periodPhrase,
  volumeSummary,
} from './trends-model';

function point(key: string, total: number, over: Partial<SeriesPoint> = {}): SeriesPoint {
  return {
    key,
    label: key,
    total,
    issues: Math.round(total * 0.8),
    enquiries: total - Math.round(total * 0.8),
    prev: null,
    partial: false,
    gap: false,
    median_resolution_hours: null,
    ...over,
  };
}

describe('trends model', () => {
  describe('rollingMean', () => {
    it('averages the current and two previous buckets, null until the window is full', () => {
      expect(rollingMean([3, 6, 9, 12])).toEqual([null, null, 6, 9]);
    });

    it('is null wherever the window holds a missing value', () => {
      expect(rollingMean([3, 6, null, 12, 15, 18])).toEqual([null, null, null, null, null, 15]);
    });
  });

  describe('splitIncomplete', () => {
    it('keeps complete buckets on the main line and bridges into incomplete ones', () => {
      const out = splitIncomplete([10, 20, 30, 5], [false, false, false, true]);
      expect(out.complete).toEqual([10, 20, 30, null]);
      expect(out.incomplete).toEqual([null, null, 30, 5]);
    });

    it('draws no incomplete line when every bucket is complete', () => {
      expect(splitIncomplete([1, 2], [false, false]).incomplete).toEqual([null, null]);
    });
  });

  describe('completeWindow', () => {
    it('trims incomplete buckets at either edge only', () => {
      const s = [
        point('a', 1, { partial: true }),
        point('b', 2),
        point('c', 3, { gap: true }),
        point('d', 4),
        point('e', 5, { partial: true }),
      ];
      expect(completeWindow(s, 'month', null)).toEqual({ start: 1, end: 4 });
    });

    it('keeps everything when no bucket is complete', () => {
      expect(completeWindow([point('a', 1, { partial: true })], 'month', null)).toEqual({ start: 0, end: 1 });
    });

    it('also trims leading buckets from before the data starts', () => {
      const s = [point('2025-11', 0), point('2025-12', 0), point('2026-01', 5), point('2026-02', 6)];
      expect(completeWindow(s, 'month', { first: '2026-01-02', last: '2026-07-10' })).toEqual({ start: 2, end: 4 });
    });
  });

  describe('trendBadge', () => {
    it('compares the mean of the last third with the first third', () => {
      expect(trendBadge([10, 10, 10, 15, 15, 15])).toEqual({ trend: 'rising', pct: 50 });
      expect(trendBadge([20, 20, 15, 15, 10, 10])).toEqual({ trend: 'falling', pct: -50 });
    });

    it('calls small moves steady', () => {
      expect(trendBadge([10, 10, 10, 11, 11, 11])).toEqual({ trend: 'steady', pct: 10 });
      // +100% but under one ticket per bucket of change
      expect(trendBadge([0.4, 0.4, 0.4, 0.8, 0.8, 0.8]).trend).toBe('steady');
    });

    it('has no percentage when the first third is empty', () => {
      expect(trendBadge([0, 0, 0, 3, 3, 3])).toEqual({ trend: 'rising', pct: null });
      expect(trendBadge([0, 0, 0])).toEqual({ trend: 'steady', pct: null });
    });

    it('needs at least three buckets', () => {
      expect(trendBadge([1, 50])).toEqual({ trend: 'steady', pct: null });
    });
  });

  describe('topicTrends', () => {
    it('totals every bucket but judges the trend on complete buckets only', () => {
      const series = [point('a', 0), point('b', 0), point('c', 0), point('d', 0, { partial: true })];
      const [t] = topicTrends([{ label: 'Printer Issue', points: [10, 10, 20, 1] }], series, 'month', null);
      expect(t.label).toBe('Printer Issue');
      expect(t.total).toBe(41);
      expect(t.values).toEqual([10, 10, 20]);
      expect(t.badge).toEqual({ trend: 'rising', pct: 100 });
    });
  });

  describe('issueShare', () => {
    it('is the issue percentage per bucket and null for empty buckets', () => {
      expect(issueShare([point('a', 10), point('b', 0)])).toEqual([80, null]);
    });

    it('leaves incomplete buckets out', () => {
      expect(issueShare([point('a', 10), point('b', 5, { partial: true })])).toEqual([80, null]);
    });
  });

  describe('channelSplit', () => {
    const series = [point('2025-12', 100), point('2026-01', 120), point('2026-02', 90)];
    const walkups = [point('2025-12', 0), point('2026-01', 30), point('2026-02', 20)];

    it('splits each bucket into walk-ups and incidents by key', () => {
      const coverage = { interaction: { first: '2025-01-01', last: '2026-12-31' }, incident: { first: '2020-01-01', last: '2026-12-31' } };
      expect(channelSplit(series, walkups, 'month', coverage)).toEqual({
        walkups: [0, 30, 20],
        incidents: [100, 90, 70],
      });
    });

    it('leaves a dataset blank (not zero) where it has no data yet', () => {
      const coverage = { interaction: { first: '2026-01-02', last: '2026-07-10' }, incident: { first: '2024-01-01', last: '2026-01-31' } };
      expect(channelSplit(series, walkups, 'month', coverage)).toEqual({
        walkups: [null, 30, 20],
        incidents: [100, 90, null],
      });
    });

    it('leaves incomplete buckets out of both lines', () => {
      const coverage = { interaction: { first: '2025-01-01', last: '2026-12-31' }, incident: { first: '2020-01-01', last: '2026-12-31' } };
      const partial = [...series.slice(0, 2), { ...series[2], partial: true }];
      expect(channelSplit(partial, walkups, 'month', coverage)).toEqual({ walkups: [0, 30, null], incidents: [100, 90, null] });
    });

    it('leaves walk-ups blank everywhere when that dataset was never uploaded', () => {
      const coverage = { interaction: null, incident: { first: '2020-01-01', last: '2026-12-31' } };
      expect(channelSplit(series, [], 'month', coverage).walkups).toEqual([null, null, null]);
    });
  });

  describe('volumeLines', () => {
    const SPAN = { first: '2024-01-01', last: '2026-07-13' };
    const series = [
      point('2026-04', 30, { prev: 20 }),
      point('2026-05', 60, { prev: 40 }),
      point('2026-06', 90, { prev: 50 }),
      point('2026-07', 10, { prev: 45, partial: true }),
      point('2026-08', 0, { prev: 41, partial: true }),
    ];

    it('draws tickets solid, last year dashed and a three-period rolling average ghost', () => {
      const lines = volumeLines(series, 'yoy', 'month', SPAN, -365);
      expect(lines.map((l) => [l.name, l.style])).toEqual([
        ['Tickets', 'solid'],
        ['Incomplete month', 'partial'],
        ['Same period last year', 'dashed'],
        ['3-month average', 'ghost'],
      ]);
      expect(lines[0].values).toEqual([30, 60, 90, null, null]);
      // August starts after the data ends: blank, never a fake zero
      expect(lines[1].values).toEqual([null, null, 90, 10, null]);
      expect(lines[2].values).toEqual([20, 40, 50, 45, 41]);
      expect(lines[3].values).toEqual([null, null, 60, null, null]);
    });

    it('names the comparison after the compare mode and drops it when there is none', () => {
      const complete = series.slice(0, 3);
      expect(volumeLines(complete, 'prev', 'week', null, null).map((l) => l.name)).toEqual(['Tickets', 'Previous period', '3-week average']);
      const noPrev = complete.map((p) => ({ ...p, prev: null }));
      expect(volumeLines(noPrev, 'none', 'day', null, null).map((l) => l.name)).toEqual(['Tickets', '3-day average']);
    });

    it('blanks buckets from before the data starts, for this period and the comparison', () => {
      const walkups = [point('2025-12', 0, { prev: 0 }), point('2026-01', 50, { prev: 0 }), point('2026-02', 60, { prev: 0 })];
      const lines = volumeLines(walkups, 'yoy', 'month', { first: '2026-01-02', last: '2026-07-10' }, -365);
      expect(lines.map((l) => l.name)).toEqual(['Tickets', '3-month average']);
      expect(lines[0].values).toEqual([null, 50, 60]);
    });
  });

  describe('incompleteNote', () => {
    const THROUGH_JUL = { first: '2024-01-01', last: '2026-07-13' };
    it('names faded buckets and buckets with no data yet', () => {
      const series = [point('2026-06', 9), point('2026-07', 5, { partial: true }), point('2026-08', 0, { partial: true }), point('2026-09', 0, { partial: true })];
      expect(incompleteNote(series, 'month', THROUGH_JUL)).toBe(
        'Faded: 2026-07 is only partly covered by the data, so the 3-month average skips it. No data yet for 2026-08 to 2026-09.',
      );
      expect(incompleteNote(series.slice(0, 1), 'month', THROUGH_JUL)).toBe('');
    });

    it('lists separate runs of empty buckets separately', () => {
      const series = ['2025-11', '2025-12', '2026-01', '2026-02', '2026-08', '2026-09'].map((k, i) => point(k, i === 2 || i === 3 ? 5 : 0));
      expect(incompleteNote(series, 'month', { first: '2026-01-02', last: '2026-07-10' })).toBe(
        'No data yet for 2025-11 to 2025-12 and 2026-08 to 2026-09.',
      );
    });

    it('says when a bucket is partial because the period cuts it, not the data', () => {
      const series = [point('2026-03', 4, { partial: true }), point('2026-04', 9), point('2026-05', 9)];
      expect(incompleteNote(series, 'month', THROUGH_JUL, { date_from: '2026-03-15', date_to: '2026-05-31' })).toBe(
        "Faded: 2026-03 is cut by the period's start or end, so the 3-month average skips it.",
      );
    });

    it('tells the mix charts which partly covered buckets they leave out', () => {
      const series = [point('2026-06', 9), point('2026-07', 5, { partial: true }), point('2026-08', 0, { partial: true })];
      expect(mixNote(series, 'month', THROUGH_JUL)).toBe('2026-07 is only partly covered by the data, so the mix charts leave it out.');
      expect(mixNote(series.slice(0, 1), 'month', THROUGH_JUL)).toBe('');
    });
  });

  describe('short ranges', () => {
    const today = new Date(2026, 9, 3);

    it('flags periods under eight weeks', () => {
      expect(isShortRange({ from: '2026-07-06', to: '2026-07-12' })).toBeTrue();
      expect(isShortRange({ from: '2026-05-01', to: '2026-06-30' })).toBeFalse();
      expect(isShortRange({ from: '', to: '' })).toBeFalse();
    });

    it('offers only long quick ranges that differ from the current one', () => {
      const keys = quickRanges(today, '2026-07-13', { from: '2025-10-01', to: '2026-09-30' }, 4).map((q) => q.key);
      expect(keys).toEqual(['fy', 'ytd', 'all']);
      expect(quickRanges(today, '2026-07-13', { from: '2026-07-06', to: '2026-07-12' }, 4).map((q) => q.key)).toEqual([
        'last-12m', 'fy', 'ytd', 'all',
      ]);
    });

    it("leaves out a financial year that is the calendar year, and names any other by its months", () => {
      const week = { from: '2026-07-06', to: '2026-07-12' };
      expect(quickRanges(today, null, week, 1).map((q) => q.key)).toEqual(['last-12m', 'ytd', 'all']);
      expect(quickRanges(today, null, week, 7)[1]).toEqual({ key: 'fy', label: 'This FY (Jul to Jun)', range: { from: '2026-07-01', to: '2026-10-03' } });
    });
  });

  describe('volumeSummary', () => {
    const today = new Date(2026, 9, 3);
    const covered = {
      interaction: { first: '2024-01-01', last: '2026-07-12' },
      incident: { first: '2024-01-01', last: '2026-07-13' },
    };

    it('gives the change against the comparison in words for the compare mode', () => {
      const ins = makeInsight();
      expect(volumeSummary(ins, '', covered, today)).toEqual(jasmine.objectContaining({ pct: 25, abs: 20, against: 'vs previous period', caveat: '' }));
      const yoy = makeInsight({ period: { ...ins.period, compare: 'yoy' } });
      expect(volumeSummary(yoy, '', covered, today)?.against).toBe('vs same period last year');
    });

    it('is null without a comparison, and shows the count change alone on a small base', () => {
      const ins = makeInsight();
      expect(volumeSummary(makeInsight({ totals: { ...ins.totals, prev: null } }), '', covered, today)).toBeNull();
      const small = { ...ins.totals, delta_pct: { ...ins.totals.delta_pct, total: null } };
      expect(volumeSummary(makeInsight({ totals: small }), '', covered, today))
        .toEqual(jasmine.objectContaining({ pct: null, abs: 20, against: 'vs previous period', caveat: '' }));
    });

    it('withholds the change when the data in scope ends before the period does', () => {
      const ins = makeInsight();
      const period = {
        ...ins.period, compare: 'yoy' as const, date_from: '2025-10-01', date_to: '2026-09-30',
        prev_from: '2024-10-01', prev_to: '2025-09-30', partial: true,
      };
      expect(volumeSummary(makeInsight({ period }), 'incident', covered, today)).toEqual(jasmine.objectContaining({
        pct: null, abs: null, against: 'Not compared with last year',
        caveat: 'No incidents after 13 Jul 2026, but the comparison is complete.',
      }));
      expect(volumeSummary(makeInsight({ period }), '', covered, today)?.caveat).toBe(
        'No walk-ups after 12 Jul 2026 or incidents after 13 Jul 2026, but the comparison is complete.',
      );
    });

    it('withholds the change when a dataset in scope starts after the comparison does', () => {
      const ins = makeInsight();
      const late = { ...covered, interaction: { first: '2026-07-01', last: '2026-07-12' } };
      expect(volumeSummary(ins, '', late, today)).toEqual(jasmine.objectContaining({
        pct: null, abs: null, against: 'Not compared with the previous period',
        caveat: 'No walk-ups before 1 Jul 2026, so the comparison lacks them.',
      }));
      expect(volumeSummary(ins, 'incident', late, today)?.pct).toBe(25);
    });

    it('names the comparison and its tickets', () => {
      const s = volumeSummary(makeInsight(), '', covered, today);
      expect([s?.prev, s?.prevRange, s?.through]).toEqual([80, 'Week 27, 29 Jun to 5 Jul 2026', '']);
    });

    it('keeps the change when the API compared only the days every dataset covers', () => {
      const ins = makeInsight();
      const period = {
        ...ins.period, compare: 'yoy' as const, date_from: '2025-10-01', date_to: '2026-09-30',
        prev_from: '2024-10-01', prev_to: '2025-09-30', partial: true,
      };
      const totals = { ...ins.totals, compared: 96, compared_to: '2026-07-12' };
      const s = volumeSummary(makeInsight({ period, totals }), '', covered, today);
      expect(s?.pct).toBe(25);
      expect(s?.through).toBe('Change through 12 Jul: 96 vs 80 tickets');
    });

    it('keeps the change for a period running to today with data through yesterday', () => {
      const ins = makeInsight();
      const period = { ...ins.period, date_to: '2026-10-03', data_through: { interaction: '2026-10-02', incident: '2026-10-02' } };
      expect(volumeSummary(makeInsight({ period }), '', covered, today)?.pct).toBe(25);
    });
  });

  describe('emptyRanges', () => {
    it('offers the twelve months to the latest data, then all time', () => {
      expect(emptyRanges('2024-03-10', { from: '2025-10-01', to: '2026-09-30' })).toEqual([
        { label: 'Show the 12 months to 10 Mar 2024', range: { from: '2023-04-01', to: '2024-03-10' } },
        { label: 'Show all time', range: { from: '', to: '' } },
      ]);
    });

    it('leaves out the range already shown, and offers nothing without data', () => {
      expect(emptyRanges('2024-03-10', { from: '', to: '' }).map((r) => r.label)).toEqual(['Show the 12 months to 10 Mar 2024']);
      expect(emptyRanges('2024-03-10', { from: '2023-04-01', to: '2024-03-10' }).map((r) => r.label)).toEqual(['Show all time']);
      expect(emptyRanges(null, { from: '2025-10-01', to: '2026-09-30' })).toEqual([]);
    });
  });

  describe('coverage and channel notes', () => {
    const sources: Sources = {
      batches: [],
      datasets: [
        { dataset: 'interaction', first: '2026-01-02', last: '2026-07-10T16:00:00', rows: 9, gaps: [], missing_since: null, stale_days: null, last_upload_at: null },
        { dataset: 'incident', first: null, last: null, rows: 0, gaps: [], missing_since: null, stale_days: null, last_upload_at: null },
      ],
    };

    it('reads first and last accounted day per dataset, null when never uploaded', () => {
      // walk-ups through Friday 10 Jul cover the weekend
      expect(coverageOf(sources)).toEqual({ interaction: { first: '2026-01-02', last: '2026-07-12' }, incident: null });
      expect(coverageOf(null)).toEqual({ interaction: null, incident: null });
    });

    it('spans every dataset in scope', () => {
      const both = { interaction: { first: '2026-01-02', last: '2026-07-10' }, incident: { first: '2024-01-01', last: '2026-07-13' } };
      expect(scopeSpan(both, '')).toEqual({ first: '2024-01-01', last: '2026-07-13' });
      expect(scopeSpan(both, 'interaction')).toEqual({ first: '2026-01-02', last: '2026-07-10' });
      expect(scopeSpan(coverageOf(sources), 'incident')).toBeNull();
    });

    it('explains why a channel line starts late or is missing', () => {
      expect(channelNote(coverageOf(sources), '2025-08-01')).toBe(
        'No walk-ups before 2 Jan 2026. No incidents have been uploaded.',
      );
      expect(channelNote(coverageOf(sources), '2026-02-01')).toBe('No incidents have been uploaded.');
    });
  });

  describe('channelStatus', () => {
    const q: InsightQuery = { scope: 'interaction', date_from: '2025-08-01', date_to: '2026-07-31', compare: 'none', noise: 'show' };
    const data = makeInsight({ period: { ...makeInsight().period, granularity: 'month' } });

    it('is hidden without a query and failed on error', () => {
      expect(channelStatusOf(null, null, null, null, 'month')).toBe('hidden');
      expect(channelStatusOf(q, q, null, 'Boom', 'month')).toBe('error');
    });

    it('is ready only when the answer is for this query at the same granularity', () => {
      expect(channelStatusOf(q, q, data, null, 'month')).toBe('ready');
      expect(channelStatusOf(q, { ...q, date_from: '2024-08-01' }, data, null, 'month')).toBe('loading');
      expect(channelStatusOf(q, q, data, null, 'week')).toBe('loading');
      expect(channelStatusOf(q, null, null, null, 'month')).toBe('loading');
    });
  });

  describe('periodPhrase', () => {
    it('names presets in words and other periods by their label', () => {
      expect(periodPhrase('ytd', '1 Jan to 30 Oct 2026')).toBe('this year to date');
      expect(periodPhrase('custom', 'Oct 2026')).toBe('in Oct 2026');
    });
  });
});
