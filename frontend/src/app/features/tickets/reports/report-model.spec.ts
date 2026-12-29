import { Report, ReportDataset, Sources } from '../models';
import {
  coverageNotes,
  uncoveredDatasets,
  digestTiles,
  freshestData,
  mailtoUrl,
  parseTeams,
  pngFilename,
  teamChips,
  toggleTeam,
} from './report-model';

function dataset(ds: ReportDataset['dataset'], total: number, prev: number, delta: number | null): ReportDataset {
  return {
    dataset: ds,
    label: ds === 'interaction' ? 'Walk-ups' : 'Incidents',
    total,
    prev,
    delta_pct: delta,
    topics: [{ label: ds === 'interaction' ? 'Authenticator or MFA' : 'Hardware Issue', count: 10, teams: [] }],
    context: [],
    more_topics: 3,
    more_tickets: 12,
  };
}

function report(datasets: ReportDataset[]): Report {
  const total = datasets.reduce((s, d) => s + d.total, 0);
  const prev = datasets.reduce((s, d) => s + d.prev, 0);
  return {
    period: { date_from: '2026-07-06', date_to: '2026-07-12', label: 'Week 28, 6-12 Jul 2026', prev_from: '2026-06-29', prev_to: '2026-07-05' },
    total,
    prev_total: prev,
    delta_pct: prev ? -7 : null,
    datasets,
    teams: [{ label: 'IT', count: total }],
    email: { subject: 'S', body: 'B' },
  };
}

function sources(walkups: string | null, incidents: string | null): Sources {
  const ds = (dataset: 'interaction' | 'incident', last: string | null) => ({
    dataset,
    first: last ? '2026-01-02' : null,
    last,
    rows: last ? 10 : 0,
    gaps: [],
    missing_since: null,
    stale_days: null,
    last_upload_at: null,
  });
  return { datasets: [ds('interaction', walkups), ds('incident', incidents)], batches: [] };
}

describe('report-model', () => {
  describe('parseTeams', () => {
    it('reads a stored JSON list of team names', () => {
      expect(parseTeams('["IT","Network"]')).toEqual(['IT', 'Network']);
    });

    it('falls back to all teams for missing, broken or wrongly shaped values', () => {
      expect(parseTeams(null)).toEqual([]);
      expect(parseTeams('{not json')).toEqual([]);
      expect(parseTeams('{"a":1}')).toEqual([]);
      expect(parseTeams('"IT"')).toEqual([]);
    });

    it('drops non-strings, blanks and duplicates', () => {
      expect(parseTeams('["IT", 3, "", " ", null, "IT", "Apps"]')).toEqual(['IT', 'Apps']);
    });
  });

  describe('toggleTeam', () => {
    it('adds and removes a team without touching the input', () => {
      const start = ['IT'];
      expect(toggleTeam(start, 'Apps')).toEqual(['IT', 'Apps']);
      expect(toggleTeam(start, 'IT')).toEqual([]);
      expect(start).toEqual(['IT']);
    });
  });

  describe('teamChips', () => {
    it('lists every team in the period, marks the selected ones and keeps selected teams that have no tickets', () => {
      const chips = teamChips(
        [{ label: 'IT', count: 140 }, { label: 'Unassigned', count: 7 }],
        ['Unassigned', 'Network'],
      );
      expect(chips).toEqual([
        { label: 'IT', count: 140, selected: false },
        { label: 'Unassigned', count: 7, selected: true },
        { label: 'Network', count: 0, selected: true },
      ]);
    });

    it('keeps the selected teams, without counts, when the team list is unknown', () => {
      expect(teamChips(null, ['Network'])).toEqual([{ label: 'Network', count: null, selected: true }]);
    });
  });

  it('names the PNG after the period it covers', () => {
    expect(pngFilename(report([]), 'tech_ticket_summary')).toBe('tech_ticket_summary_2026-07-06_2026-07-12.png');
  });

  describe('mailtoUrl', () => {
    it('encodes subject and body, with CRLF line breaks', () => {
      const url = mailtoUrl('IT weekly, 6 to 12 Jul & more', "Director,\n\nFor the Director's review.");
      expect(url).toBe(
        'mailto:?subject=IT%20weekly%2C%206%20to%2012%20Jul%20%26%20more&body=Director%2C%0D%0A%0D%0AFor%20the%20Director\'s%20review.',
      );
    });
  });

  describe('digestTiles', () => {
    it('gives the total and both datasets with absolute and relative deltas', () => {
      const tiles = digestTiles(report([dataset('interaction', 54, 59, -8.5), dataset('incident', 93, 99, -6.1)]));
      expect(tiles.map((t) => [t.label, t.value, t.deltaPct, t.deltaAbs])).toEqual([
        ['Tickets', 147, -7, -11],
        ['Walk-ups', 54, -8.5, -5],
        ['Incidents', 93, -6.1, -6],
      ]);
      expect(tiles[0].hint).toBe('Previous period: 158');
      expect(tiles[1].hint).toBe('Top topic: Authenticator or MFA (10)');
      expect(tiles[1].accent).toBe('walkup');
      expect(tiles[2].accent).toBe('incident');
    });

    it('shows a dataset with no rows as zero with no comparison, never NaN', () => {
      const tiles = digestTiles(report([dataset('incident', 93, 0, null)]));
      const walkups = tiles[1];
      expect(walkups.value).toBe(0);
      expect(walkups.deltaPct).toBeNull();
      expect(walkups.deltaAbs).toBeNull();
      expect(walkups.hint).toBe('No walk-ups this period or the one before');
      expect(tiles[2].deltaAbs).toBeNull();
      expect(tiles[0].deltaPct).toBeNull();
      expect(tiles[0].deltaAbs).toBeNull();
    });
  });

  describe('coverageNotes', () => {
    const range = { from: '2026-07-06', to: '2026-07-12' };
    const today = new Date(2026, 9, 3);

    it('flags datasets that end before the period does or were never uploaded', () => {
      expect(coverageNotes(sources('2026-07-09', null), range, today)).toEqual([
        'No walk-up data after 9 Jul. Upload the latest export',
        'No incident data uploaded yet, so the report leaves incidents out',
      ]);
    });

    it('says nothing when the period is fully covered or sources are unknown', () => {
      expect(coverageNotes(sources('2026-07-10', '2026-07-13'), range, today)).toEqual([]); // walk-ups shut Sat/Sun
      expect(coverageNotes(sources('2026-07-12', '2026-07-13'), range, today)).toEqual([]);
      expect(coverageNotes(null, range, today)).toEqual([]);
    });

    it('gives a one-day grace like the backend: data through yesterday covers a period reaching today or later', () => {
      const month = { from: '2026-10-01', to: '2026-10-31' };
      expect(coverageNotes(sources('2026-10-02', '2026-10-02'), month, today)).toEqual([]);
      expect(coverageNotes(sources('2026-10-02', '2026-10-01'), month, today)).toEqual([
        'No incident data after 1 Oct. Upload the latest export',
      ]);
    });
  });

  describe('data gaps', () => {
    const june = { from: '2024-06-01', to: '2024-06-30' };
    const today = new Date(2026, 9, 3);
    const gapped = (acknowledged: boolean): Sources => {
      const s = sources('2026-10-02', '2026-10-02');
      const gap = { dataset: 'interaction' as const, from: '2024-05-20', to: '2024-08-20', acknowledged, reason: '', ack_id: null };
      return { ...s, datasets: s.datasets.map((d) => (d.dataset === 'interaction' ? { ...d, gaps: [gap] } : d)) };
    };

    it('warns when the period falls in an unacknowledged gap and marks that tile as no data', () => {
      expect(coverageNotes(gapped(false), june, today)).toEqual([
        'No walk-up data 20 May 2024 to 20 Aug 2024, so walk-up numbers are incomplete',
      ]);
      expect(uncoveredDatasets(gapped(false), june)).toEqual(['interaction']);
      const tiles = digestTiles(report([dataset('incident', 93, 99, -6.1)]), ['interaction']);
      expect(tiles[1].noData).toBeTrue();
      expect(tiles[1].deltaPct).toBeNull();
      expect(tiles[2].noData).toBeUndefined();
    });

    it('stays quiet about acknowledged gaps', () => {
      expect(coverageNotes(gapped(true), june, today)).toEqual([]);
      expect(uncoveredDatasets(gapped(true), june)).toEqual([]);
    });
  });

  it('finds the freshest dataset date', () => {
    expect(freshestData(sources('2026-07-10', '2026-07-13'))).toBe('2026-07-13');
    expect(freshestData(sources(null, null))).toBeNull();
    expect(freshestData(null)).toBeNull();
  });
});
