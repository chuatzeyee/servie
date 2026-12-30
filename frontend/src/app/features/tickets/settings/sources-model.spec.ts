import { SourceBatch, SourceDataset } from '../models';
import {
  coveredSpans,
  deleteImpact,
  gapDays,
  monthTicks,
  spanText,
  timelineDomain,
  xOf,
} from './sources-model';

function dataset(over: Partial<SourceDataset>): SourceDataset {
  return {
    dataset: 'incident',
    first: '2024-01-01',
    last: '2026-07-13',
    rows: 12000,
    gaps: [],
    missing_since: null,
    stale_days: null,
    last_upload_at: null,
    ...over,
  };
}

const gap = (from: string, to: string) => ({
  dataset: 'incident' as const,
  from,
  to,
  acknowledged: false,
  reason: '',
  ack_id: null,
});

describe('sources-model', () => {
  it('splits the covered range around the gaps', () => {
    const ds = dataset({
      gaps: [gap('2024-02-10', '2024-03-10'), gap('2024-01-02', '2024-02-04')],
    });
    expect(coveredSpans(ds)).toEqual([
      { from: '2024-01-01', to: '2024-01-01' },
      { from: '2024-02-05', to: '2024-02-09' },
      { from: '2024-03-11', to: '2026-07-13' },
    ]);
  });

  it('has no covered span for a dataset that was never uploaded', () => {
    expect(coveredSpans(dataset({ first: null, last: null, rows: 0 }))).toEqual([]);
  });

  it('runs the timeline from the first month with data to the end of the current month', () => {
    const domain = timelineDomain(
      [dataset({}), dataset({ dataset: 'interaction', first: '2026-01-02', last: '2026-07-10' })],
      new Date(2026, 9, 3),
    );
    expect(domain).toEqual({ from: '2024-01-01', to: '2026-11-01' });
  });

  it('falls back to the last 12 months when nothing is uploaded', () => {
    const domain = timelineDomain([dataset({ first: null, last: null })], new Date(2026, 9, 3));
    expect(domain).toEqual({ from: '2025-11-01', to: '2026-11-01' });
  });

  it('places dates proportionally and gives every month a tick', () => {
    const domain = { from: '2026-01-01', to: '2026-03-01' };
    expect(xOf('2026-01-01', domain, 590)).toBe(0);
    expect(xOf('2026-03-01', domain, 590)).toBe(590);
    expect(xOf('2026-02-01', domain, 590)).toBe(310);
    expect(monthTicks(domain).map((t) => t.iso)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
    expect(monthTicks(domain)[0]).toEqual({ iso: '2026-01-01', month: 'Jan', year: 2026, yearStart: true });
  });

  it('writes spans compactly', () => {
    expect(spanText('2026-01-02', '2026-07-10')).toBe('2 Jan to 10 Jul 2026');
    expect(spanText('2024-01-01', '2026-07-13')).toBe('1 Jan 2024 to 13 Jul 2026');
    expect(spanText('2026-07-10', '2026-07-10')).toBe('10 Jul 2026');
    expect(spanText('2026-07-13', '2026-07-16')).toBe('13-16 Jul 2026');
    expect(spanText(null, null)).toBe('No dated tickets');
  });

  it('counts gap days inclusively', () => {
    expect(gapDays(gap('2024-01-02', '2024-02-04'))).toBe(34);
  });

  it('describes what deleting a file removes', () => {
    const batch: SourceBatch = {
      id: 2,
      filename: 'walkups.xlsx',
      dataset: 'interaction',
      row_count: 1000,
      live_rows: 1000,
      first_opened: '2026-01-02',
      last_opened: '2026-07-10',
      uploaded_by: null,
      created_at: '2026-10-03T00:00:00+00:00',
    };
    expect(deleteImpact(batch)).toBe('Deletes 1,000 tickets from 2 Jan to 10 Jul 2026 for good, unless another upload has them too.');
    expect(deleteImpact({ ...batch, row_count: 1, first_opened: null, last_opened: null })).toBe(
      'Deletes 1 ticket from this file for good, unless another upload has them too.',
    );
  });
});
