import { InsightQuery } from '../models';
import { insight, period, point, rankRow } from './deck-fixtures';
import {
  breakdownDims,
  bucketTarget,
  drillHeader,
  drillQuery,
  drillTrend,
  ordinal,
  sampleDate,
  samplesQuery,
} from './deck-drill-model';

const base: InsightQuery = { scope: '', date_from: '2026-07-06', date_to: '2026-07-12', compare: 'prev', noise: 'hide' };

describe('drill queries', () => {
  it('narrows the insight and the samples to the drilled label', () => {
    const target = { dim: 'application' as const, label: 'Excel' };
    expect(drillQuery(base, target)).toEqual({ ...base, application: 'Excel' });
    expect(samplesQuery(base, target)).toEqual({
      scope: '', date_from: '2026-07-06', date_to: '2026-07-12', application: 'Excel',
      q: '', sort: '-opened', page: 1, limit: 6,
    });
  });

  it('narrows a bucket drill to the bucket dates, without a filter', () => {
    const target = { dim: 'bucket' as const, label: 'Tue 7', from: '2026-07-07', to: '2026-07-07' };
    expect(drillQuery(base, target)).toEqual({ ...base, date_from: '2026-07-07', date_to: '2026-07-07' });
  });
});

describe('bucketTarget', () => {
  it('spans one day, one week or one month, clamped to the period', () => {
    expect(bucketTarget(point('2026-07-07', 'Tue 7', 3), period())).toEqual(
      { dim: 'bucket', label: 'Tue 7', from: '2026-07-07', to: '2026-07-07' },
    );
    const quarter = period({ date_from: '2026-04-01', date_to: '2026-06-30', granularity: 'week' });
    expect(bucketTarget(point('2026-03-30', '30 Mar', 3), quarter)).toEqual(
      { dim: 'bucket', label: '30 Mar', from: '2026-04-01', to: '2026-04-05' },
    );
    const year = period({ date_from: '2025-07-15', date_to: '2026-07-14', granularity: 'month' });
    expect(bucketTarget(point('2026-02', 'Feb 26', 3), year)).toEqual(
      { dim: 'bucket', label: 'Feb 26', from: '2026-02-01', to: '2026-02-28' },
    );
    expect(bucketTarget(point('2026-07', 'Jul 26', 3), year)?.to).toBe('2026-07-14');
  });
});

describe('drillHeader', () => {
  it('reads count, share, change and rank from the slide the bar came from', () => {
    const i = insight({ topics: [rankRow('Email Issue', 11, { share: 7.5 }), rankRow('Authenticator or MFA', 10, { share: 6.8 })] });
    expect(drillHeader(i, { dim: 'topic', label: 'Authenticator or MFA' })).toEqual({
      kicker: 'Topic', title: 'Authenticator or MFA', count: 10, share: 6.8, shareOf: 'all tickets', delta: 2, deltaPct: 20,
      rank: 2, of: 2, noun: 'topics', rankText: '2nd of 2 topics',
    });
  });

  it('degrades to nulls for a label outside the ranking', () => {
    expect(drillHeader(insight(), { dim: 'team', label: 'Nobody' })).toEqual({
      kicker: 'Team', title: 'Nobody', count: null, share: null, shareOf: 'assigned tickets', delta: null, deltaPct: null,
      rank: null, of: 2, noun: 'teams', rankText: null,
    });
  });

  it('ranks a bucket among the period buckets and compares it with its aligned bucket', () => {
    expect(drillHeader(insight(), { dim: 'bucket', label: 'Tue 7', from: '2026-07-07', to: '2026-07-07' })).toEqual({
      kicker: 'Day', title: 'Tue 7', count: 25, share: 16.7, shareOf: 'all tickets', delta: 5, deltaPct: 25,
      rank: 2, of: 3, noun: 'days', rankText: '2nd busiest of 3 days',
    });
  });

  it('shares a team over the tickets that have a team', () => {
    const i = insight({ teams: [rankRow('IT', 30, { share: 10 }), rankRow('Network', 10, { share: 3 })] });
    const h = drillHeader(i, { dim: 'team', label: 'IT' });
    expect([h.share, h.shareOf, h.rankText]).toEqual([75, 'assigned tickets', '1st of 2 teams']);
  });

  it('names a partial week by its dates and days', () => {
    const p = period({ date_from: '2026-06-01', date_to: '2026-06-30', granularity: 'week' });
    const i = insight({ period: p, series: [point('2026-06-22', '22 Jun', 40), point('2026-06-29', '29 Jun', 9, { partial: true })] });
    const h = drillHeader(i, { dim: 'bucket', label: '29 Jun', from: '2026-06-29', to: '2026-06-30' });
    expect(h.title).toBe('29 to 30 Jun, 2 days, partial week');
    expect(h.rankText).toBe('2nd busiest of 2 weeks');
    const full = drillHeader(i, { dim: 'bucket', label: '22 Jun', from: '2026-06-22', to: '2026-06-28' });
    expect(full.title).toBe('22 to 28 Jun');
  });

  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 26, 101].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '26th', '101st'],
    );
  });

  it('has no change for a bucket whose comparison was zero', () => {
    const i = insight({ series: [point('2026-07-06', 'Mon 6', 4, { prev: 0 }), point('2026-07-07', 'Tue 7', 2)] });
    const h = drillHeader(i, { dim: 'bucket', label: 'Mon 6', from: '2026-07-06', to: '2026-07-06' });
    expect([h.delta, h.deltaPct]).toEqual([4, null]);
  });
});

describe('breakdownDims', () => {
  it('shows the two other dimensions, skipping teams when only one team appears', () => {
    expect(breakdownDims('topic', insight())).toEqual(['applications', 'teams']);
    expect(breakdownDims('topic', insight({ teams: [rankRow('IT', 9)] }))).toEqual(['applications', 'families']);
    expect(breakdownDims('application', insight())).toEqual(['topics', 'teams']);
    expect(breakdownDims('team', insight())).toEqual(['topics', 'applications']);
    expect(breakdownDims('bucket', insight())).toEqual(['topics', 'applications']);
  });
});

describe('drillTrend', () => {
  it('uses the trailing weekly spark for a day-granularity period', () => {
    const t = drillTrend(insight(), 'topic');
    expect(t.caption).toBe('Last 2 weeks');
    expect(t.points.map((p) => [p.label, p.total, p.issues, p.enquiries])).toEqual([
      ['29 Jun', 160, 140, 20],
      ['6 Jul', 150, 130, 20],
    ]);
  });

  it('uses the period series for longer periods and for bucket drills', () => {
    const months = insight({ period: period({ granularity: 'month' }) });
    expect(drillTrend(months, 'topic')).toEqual({ caption: 'By month', points: months.series });
    expect(drillTrend(insight(), 'bucket')).toEqual({ caption: 'By day', points: insight().series });
  });
});

describe('sampleDate', () => {
  it('keeps a late-evening ticket on the day it was opened (naive local time)', () => {
    expect(sampleDate('2026-07-10T23:30:00')).toBe('10 Jul, 23:30');
    expect(sampleDate(null)).toBe('-');
  });
});
