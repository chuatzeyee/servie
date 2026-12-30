import { coverageFlags } from '../state/coverage';
import { bucketRange, contextNote, emptyCopy, kpiTiles, latestDataText, rankTotal } from './brief-model';
import { makeInsight, rank } from './testing';

describe('brief-model', () => {
  describe('kpiTiles', () => {
    it('builds Tickets, Issues, Enquiries, Walk-ups, Incidents and Median resolve for scope All', () => {
      const tiles = kpiTiles(makeInsight(), '');
      // paired for a two-column grid: headline (volume, speed), kind split, channel split
      expect(tiles.map((t) => t.label)).toEqual([
        'Tickets', 'Median resolve', 'Issues', 'Enquiries', 'Walk-ups', 'Incidents',
      ]);
      const [tickets, median, issues, , walkups, incidents] = tiles;
      expect(tickets).toEqual(jasmine.objectContaining({ value: 100, deltaPct: 25, deltaAbs: 20, hint: 'Within normal range 66-122' }));
      expect(tickets.spark).toEqual([70, 80, 75, 90, 85, 60, 80, 100]);
      expect(issues).toEqual(jasmine.objectContaining({ value: 64, deltaPct: 28, deltaAbs: 14, hint: '64% of tickets', accent: 'issue' }));
      expect(walkups).toEqual(jasmine.objectContaining({ value: 40, deltaPct: 33.3, deltaAbs: 10, hint: '40% of tickets', accent: 'walkup' }));
      expect(incidents).toEqual(jasmine.objectContaining({ value: 60, deltaPct: 20, deltaAbs: 10, accent: 'incident' }));
      expect(median).toEqual(jasmine.objectContaining({ value: 26.46, format: 'hours', deltaPct: null, hint: 'p90 98.2 h, 50 resolved' }));
    });

    it('drops the dataset tiles outside scope All and the resolution tile without resolution data', () => {
      const tiles = kpiTiles(makeInsight({ resolution: null }), 'incident');
      expect(tiles.map((t) => t.label)).toEqual(['Tickets', 'Issues', 'Enquiries']);
    });

    it('never invents a delta when the comparison is zero or absent', () => {
      const base = makeInsight();
      const ins = makeInsight({
        totals: {
          ...base.totals,
          prev: { ...base.totals.prev!, by_dataset: { interaction: 0, incident: 80 } },
          delta_pct: { total: null, issues: null, enquiries: null },
          normal: null,
        },
      });
      const [tickets, , , , walkups] = kpiTiles(ins, '');
      expect(tickets.deltaPct).toBeNull();
      expect(tickets.deltaAbs).toBe(20); // the API's count change shows alone on a small base
      expect(tickets.hint).toBe('');
      expect(walkups.deltaPct).toBeNull();
      expect(walkups.deltaAbs).toBeNull();
      const none = kpiTiles(makeInsight({ totals: { ...base.totals, prev: null } }), '');
      expect(none[4].deltaPct).toBeNull();
      expect(none[0].deltaAbs).toBeNull();
    });

    it('explains a dataset with no data instead of showing a bare 0 or a fake split', () => {
      const base = makeInsight();
      const ins = makeInsight({
        period: { ...base.period, data_through: { interaction: null, incident: '2026-07-13' } },
        totals: { ...base.totals, by_dataset: { interaction: 0, incident: 100 } },
      });
      const [, , , , walkups, incidents] = kpiTiles(ins, '');
      expect(walkups.value).toBeNull();
      expect(walkups.hint).toBe('No walk-up data uploaded');
      expect(incidents.value).toBe(100);
      expect(incidents.hint).toBe('');
    });

    it('flags a dataset whose data ends before or inside the period', () => {
      const base = makeInsight();
      const before = makeInsight({
        period: { ...base.period, data_through: { interaction: '2026-06-30', incident: '2026-07-09' } },
        totals: { ...base.totals, by_dataset: { interaction: 0, incident: 100 } },
      });
      const [, , , , walkups, incidents] = kpiTiles(before, '');
      expect(walkups.value).toBeNull();
      expect(walkups.hint).toBe('No walk-up data after 30 Jun');
      expect(incidents.value).toBe(100);
      expect(incidents.hint).toBe('Data through 9 Jul');
    });

    it('shows no share for an empty period', () => {
      const base = makeInsight();
      const ins = makeInsight({
        totals: { ...base.totals, total: 0, issues: 0, enquiries: 0, by_dataset: { interaction: 0, incident: 0 } },
      });
      const [, , issues] = kpiTiles(ins, '');
      expect(issues.hint).toBe('');
    });
  });

  describe('bucketRange', () => {
    const period = { date_from: '2026-01-01', date_to: '2026-06-30' };

    it('maps a day bucket to that day', () => {
      expect(bucketRange('2026-07-08', 'day', { date_from: '2026-07-06', date_to: '2026-07-12' }))
        .toEqual({ from: '2026-07-08', to: '2026-07-08' });
    });

    it('maps a week bucket to Monday–Sunday, clipped to the period', () => {
      expect(bucketRange('2026-03-02', 'week', period)).toEqual({ from: '2026-03-02', to: '2026-03-08' });
      expect(bucketRange('2025-12-29', 'week', period)).toEqual({ from: '2026-01-01', to: '2026-01-04' });
    });

    it('maps a month bucket to the whole month, clipped to the period', () => {
      expect(bucketRange('2026-02', 'month', period)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
      expect(bucketRange('2026-06', 'month', { date_from: '2026-01-01', date_to: '2026-06-15' }))
        .toEqual({ from: '2026-06-01', to: '2026-06-15' });
    });
  });

  describe('copy', () => {
    it('notes the alerts and facilities tickets inside the totals', () => {
      const base = makeInsight();
      expect(contextNote(base)).toBe('including 4 unclassified and 8 alerts and facilities');
      const hiding = makeInsight({ totals: { ...base.totals, hidden: 100 } });
      expect(contextNote(hiding)).toBe('including 4 unclassified, 100 alerts and facilities left out');
      expect(contextNote(hiding, true)).toBe('including 4 unclassified, 100 alerts, facilities and excluded topics left out');
      expect(contextNote(makeInsight({ totals: { ...base.totals, by_class: { demand: 100, fallback: 0, context: 0 } } }))).toBe('');
    });

    it('names the latest data per dataset for the scope', () => {
      const through = { interaction: '2026-07-12', incident: '2026-07-13' };
      expect(latestDataText(through, 'incident')).toBe('Latest incident data ends 13 Jul 2026.');
      expect(latestDataText(through, '')).toBe('Latest incident data ends 13 Jul 2026; walk-up data ends 12 Jul 2026.');
      expect(latestDataText({ interaction: null, incident: null }, '')).toBe('Import a file from your ticket system to see your tickets here.');
    });

    it('writes a real empty state for a period without tickets', () => {
      const base = makeInsight();
      const ins = makeInsight({
        period: { ...base.period, date_from: '2026-09-21', date_to: '2026-09-27', data_through: { interaction: null, incident: '2026-07-13' } },
      });
      expect(emptyCopy(ins, 'incident')).toEqual({
        title: 'No tickets between 21 and 27 Sep',
        text: 'Latest incident data ends 13 Jul 2026.',
      });
      const span = makeInsight({ period: { ...ins.period, date_from: '2026-09-28', date_to: '2026-10-04' } });
      expect(emptyCopy(span, 'incident').title).toBe('No tickets between 28 Sep and 4 Oct');
      const oneDay = makeInsight({ period: { ...ins.period, date_from: '2026-09-21', date_to: '2026-09-21' } });
      expect(emptyCopy(oneDay, 'incident').title).toBe('No tickets on 21 Sep');
    });
  });

  describe('coverageFlags', () => {
    it('is empty when every dataset in scope covers the period', () => {
      expect(coverageFlags(makeInsight(), '')).toEqual([]);
    });

    it('names each dataset in scope that ends early or was never uploaded, and open gaps', () => {
      const base = makeInsight();
      const ins = makeInsight({
        period: {
          ...base.period,
          partial: true,
          data_through: { interaction: null, incident: '2026-07-09' },
          gaps: [
            { dataset: 'incident', from: '2026-07-07', to: '2026-07-08', acknowledged: false, reason: '', ack_id: null },
            { dataset: 'incident', from: '2026-07-01', to: '2026-07-06', acknowledged: true, reason: 'Pre-rollout', ack_id: 3 },
          ],
        },
      });
      expect(coverageFlags(ins, '')).toEqual([
        'Incident data ends 9 Jul',
        'No walk-up data uploaded',
        'Gap in incident data 7-8 Jul',
      ]);
      expect(coverageFlags(ins, 'incident')).toEqual(['Incident data ends 9 Jul', 'Gap in incident data 7-8 Jul']);
    });

    describe('for a period that ends today (an export pulled today never covers today)', () => {
      const today = new Date(2026, 9, 3);
      const thisWeek = (through: { interaction: string | null; incident: string | null }) => {
        const base = makeInsight();
        return makeInsight({ period: { ...base.period, date_from: '2026-09-28', date_to: '2026-10-03', data_through: through } });
      };

      it('raises no flag and keeps the share hints when the export runs through yesterday', () => {
        const ins = thisWeek({ interaction: '2026-10-02', incident: '2026-10-02' });
        expect(coverageFlags(ins, '', today)).toEqual([]);
        const [, , , , walkups, incidents] = kpiTiles(ins, '', today);
        expect(walkups.hint).toBe('40% of tickets');
        expect(incidents.hint).toBe('60% of tickets');
      });

      it('still flags an export that stops before yesterday', () => {
        const ins = thisWeek({ interaction: '2026-10-02', incident: '2026-09-30' });
        expect(coverageFlags(ins, '', today)).toEqual(['Incident data ends 30 Sep']);
        const [, , , , walkups, incidents] = kpiTiles(ins, '', today);
        expect(incidents.hint).toBe('Data through 30 Sep');
        expect(walkups.hint).toBe('');
      });

      it('expects nothing yet for a period that is only today', () => {
        const base = makeInsight();
        const ins = makeInsight({
          period: { ...base.period, date_from: '2026-10-03', date_to: '2026-10-03', data_through: { interaction: '2026-10-02', incident: '2026-10-02' } },
        });
        expect(coverageFlags(ins, '', today)).toEqual([]);
        expect(kpiTiles(ins, '', today)[5].hint).toBe('60% of tickets');
      });

      it('flags a stale export even when the period has ended', () => {
        expect(coverageFlags(makeInsight(), '', today)).toEqual([]);
        const base = makeInsight();
        const stale = makeInsight({ period: { ...base.period, data_through: { interaction: '2026-07-12', incident: '2026-07-10' } } });
        expect(coverageFlags(stale, '', today)).toEqual(['Incident data ends 10 Jul']);
      });
    });
  });

  it('sums the ranked rows for the bar-list tail', () => {
    expect(rankTotal([rank('a', 3), rank('b', 4)])).toBe(7);
    expect(rankTotal([])).toBe(0);
  });
});
