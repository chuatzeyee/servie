import { Sources } from '../tickets/models';
import { fromQueryParams } from '../tickets/state/view-state';
import { briefParams, change, eyebrow, exploreParams, hasNoData, homeLinks, homeWeek, staleNotice, weekName, weekOf } from './pulse-model';

function sources(interaction: string | null, incident: string | null, rows = 10): Sources {
  const ds = (dataset: 'interaction' | 'incident', last: string | null) => ({ dataset, rows: last ? rows : 0, last, gaps: [] });
  return { datasets: [ds('interaction', interaction), ds('incident', incident)] } as unknown as Sources;
}

describe('pulse-model', () => {
  const tuesday = new Date(2026, 9, 6); // Tue 6 Oct 2026

  it('opens on the same week as the Brief default', () => {
    const src = sources('2026-10-05', '2026-10-05');
    const week = homeWeek(tuesday, src);
    const brief = fromQueryParams({}, tuesday, '2026-10-05', 4);
    expect(week).toEqual({ from: brief.from, to: brief.to });
    expect(week).toEqual({ from: '2026-09-28', to: '2026-10-04' });
  });

  it('falls back to the latest week the data covers', () => {
    const week = homeWeek(tuesday, sources('2026-09-27', '2026-09-28'));
    expect(week).toEqual({ from: '2026-09-21', to: '2026-09-27' });
  });

  it('knows when nothing has been uploaded', () => {
    expect(hasNoData(sources(null, null))).toBeTrue();
    expect(hasNoData(sources('2026-10-01', null))).toBeFalse();
    expect(hasNoData(null)).toBeFalse();
  });

  it('labels the week', () => {
    expect(eyebrow({ from: '2026-09-28', to: '2026-10-04' }, tuesday)).toBe('Last week');
    expect(eyebrow({ from: '2026-09-21', to: '2026-09-27' }, tuesday)).toBe('Latest complete week');
    expect(weekName('2026-09-28')).toBe('Week 40');
    expect(weekOf('2026-09-28')).toEqual({ from: '2026-09-28', to: '2026-10-04' });
  });

  it('works out a change with a percent only from a base of 20', () => {
    expect(change(140, 100)).toEqual({ pct: 40, abs: 40 });
    expect(change(20, 5)).toEqual({ pct: null, abs: 15 });
    expect(change(5, 0)).toEqual({ pct: null, abs: null });
    expect(change(5, null)).toEqual({ pct: null, abs: null });
  });

  it('links every action to the shown week', () => {
    const links = homeLinks({ from: '2026-09-28', to: '2026-10-04' }, '');
    expect(links.present['from']).toBe('2026-09-28');
    expect(links.present['to']).toBe('2026-10-04');
    expect(links.present['returnUrl']).toBe('/dashboard');
    expect(links.report).toEqual({ from: '2026-09-28', to: '2026-10-04' });
    expect(links.upload).toEqual({ section: 'sources' });
    const week = { from: '2026-09-28', to: '2026-10-04' };
    expect(briefParams(week, 'incident')['scope']).toBe('incident');
    expect(exploreParams(week, '', { topic: 'Email Issue' })['topic']).toBe('Email Issue');
  });

  it('explains an older week when last week has not been uploaded', () => {
    const text = staleNotice(null, '', { from: '2026-09-21', to: '2026-09-27' }, tuesday);
    expect(text).toContain('Week 39');
    expect(text).not.toMatch(/[–—·…→]/);
    expect(staleNotice(null, '', { from: '2026-09-28', to: '2026-10-04' }, tuesday)).toBe('');
  });
});
