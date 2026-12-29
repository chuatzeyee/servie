import { makeInsight } from '../brief/testing';
import { freshnessOf } from '../ui/freshness-chip.component';
import { accountedThrough, comparisonFlags, coverageFlags, expectedThrough } from './coverage';

describe('coverage', () => {
  it('expects data through the period end, but never later than yesterday', () => {
    const today = new Date(2026, 9, 3);
    expect(expectedThrough('2026-10-04', today)).toBe('2026-10-02');
    expect(expectedThrough('2026-09-30', today)).toBe('2026-09-30');
    expect(expectedThrough('2026-10-04')).toBe('2026-10-04');
    expect(expectedThrough(null, today)).toBeNull();
  });

  it('names the year in every date when asked (ranges that cross years)', () => {
    const base = makeInsight();
    const ins = makeInsight({
      period: {
        ...base.period,
        date_from: '2025-10-01',
        date_to: '2026-09-30',
        data_through: { interaction: '2026-07-10', incident: '2026-09-30' },
        gaps: [
          { dataset: 'incident', from: '2025-12-29', to: '2026-01-06', acknowledged: false, reason: '', ack_id: null },
          { dataset: 'incident', from: '2026-03-02', to: '2026-03-10', acknowledged: false, reason: '', ack_id: null },
        ],
      },
    });
    expect(coverageFlags(ins, '', undefined, true)).toEqual([
      'Walk-up data ends 10 Jul 2026',
      'Gap in incident data 29 Dec 2025 to 6 Jan 2026',
      'Gap in incident data 2-10 Mar 2026',
    ]);
    expect(coverageFlags(ins, '')).toEqual(coverageFlags(ins, '', undefined, true)); // crosses years: automatic
    expect(coverageFlags(ins, '', undefined, false)).toEqual([
      'Walk-up data ends 10 Jul',
      'Gap in incident data 29 Dec to 6 Jan',
      'Gap in incident data 2-10 Mar',
    ]);
    const allTime = makeInsight({ period: { ...ins.period, date_from: null, date_to: null } });
    expect(coverageFlags(allTime, '')[0]).toBe('Gap in incident data 29 Dec 2025 to 6 Jan 2026');
  });

  it('counts the weekend after Friday walk-ups as covered (never for incidents)', () => {
    expect(accountedThrough('interaction', '2026-07-10')).toBe('2026-07-12'); // Fri → Sun
    expect(accountedThrough('interaction', '2026-07-11')).toBe('2026-07-12'); // Sat → Sun
    expect(accountedThrough('interaction', '2026-07-09')).toBe('2026-07-09'); // Thu: Friday is a working day
    expect(accountedThrough('incident', '2026-07-10')).toBe('2026-07-10'); // alerts arrive around the clock
    expect(accountedThrough('interaction', null)).toBeNull();
  });

  it('does not flag a week whose walk-ups end on Friday, and the freshness chip agrees', () => {
    const base = makeInsight();
    const week = { ...base.period, date_from: '2026-07-06', date_to: '2026-07-12' };
    const friday = makeInsight({ period: { ...week, data_through: { interaction: '2026-07-10', incident: '2026-07-12' } } });
    expect(coverageFlags(friday, '', new Date(2026, 6, 14))).toEqual([]);
    const thursday = makeInsight({ period: { ...week, data_through: { interaction: '2026-07-09', incident: '2026-07-12' } } });
    expect(coverageFlags(thursday, 'interaction', new Date(2026, 6, 14))).toEqual(['Walk-up data ends 9 Jul']);
    const monday = new Date(2026, 6, 13);
    expect(freshnessOf('interaction', '2026-07-10', monday)).toBe('ok');
    expect(freshnessOf('incident', '2026-07-10', monday)).toBe('behind');
  });

  it('names datasets that start after the comparison window does', () => {
    const base = makeInsight();
    const half = makeInsight({ period: { ...base.period, date_from: '2026-01-01', date_to: '2026-06-30', prev_from: '2025-07-01', prev_to: '2025-12-31' } });
    const ds = (dataset: 'interaction' | 'incident', first: string | null) =>
      ({ dataset, first, last: null, rows: 1, gaps: [], missing_since: null, stale_days: null, last_upload_at: null });
    const sources = { batches: [], datasets: [ds('interaction', '2026-01-02'), ds('incident', '2024-01-01')] };
    expect(comparisonFlags(half, '', sources)).toEqual(['No walk-up data before 2 Jan 2026 to compare']);
    expect(comparisonFlags(half, 'incident', sources)).toEqual([]);
    expect(comparisonFlags(half, '', null)).toEqual([]);
    const noPrev = makeInsight({ period: { ...half.period, prev_from: null, prev_to: null } });
    expect(comparisonFlags(noPrev, '', sources)).toEqual([]);
  });
});
