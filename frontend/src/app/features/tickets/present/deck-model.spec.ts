import { finding, insight, period, point, rankRow } from './deck-fixtures';
import {
  SlideDef,
  buildSlides,
  teamView,
  comparisonPhrase,
  dataThroughText,
  datasetSplit,
  durationText,
  keyAction,
  partialNote,
  partialPeriodText,
  resolveIndex,
  slideHeadline,
  titleLines,
  weekdayTotals,
} from './deck-model';

const ids = (slides: SlideDef[]): string[] => slides.map((s) => s.id);

describe('deck slides', () => {
  it('shows only the title slide before the insight arrives', () => {
    expect(ids(buildSlides(null))).toEqual(['title']);
  });

  it('builds every slide in spec order when the data supports it', () => {
    expect(ids(buildSlides(insight(), 2))).toEqual([
      'title', 'headline', 'changes', 'volume', 'topics', 'apps', 'when', 'resolution', 'teams', 'takeaways',
    ]);
  });

  it('ends on What changed without AI actions, so Next steps never repeats the findings', () => {
    expect(ids(buildSlides(insight())).at(-1)).toBe('teams');
    expect(ids(buildSlides(insight()))).not.toContain('takeaways');
  });

  it('drops Teams when teams cover under 5% of tickets', () => {
    const fewTeams = insight({ teams: [rankRow('IT', 4), rankRow('Desk', 2)] });
    expect(ids(buildSlides(fewTeams))).not.toContain('teams');
  });

  it('skips slides with no data', () => {
    const quiet = insight({
      findings: [],
      applications: [],
      resolution: null,
      teams: [rankRow('IT', 150)],
      totals: { ...insight().totals, total: 19 },
    });
    expect(ids(buildSlides(quiet))).toEqual(['title', 'headline', 'volume', 'topics']);
  });

  it('keeps only title and headline for an empty period, so the headline can explain it', () => {
    const empty = insight({
      totals: { ...insight().totals, total: 0, issues: 0, enquiries: 0 },
      series: [point('2026-09-21', 'Mon 21', 0)],
      topics: [],
      families: [],
      applications: [],
      teams: [],
      findings: [],
      resolution: null,
    });
    expect(ids(buildSlides(empty))).toEqual(['title', 'headline']);
  });

  it('keeps the takeaways slide when only AI actions are available', () => {
    expect(ids(buildSlides(insight({ findings: [] }), 2))).not.toContain('changes');
    expect(ids(buildSlides(insight({ findings: [] }), 2))).toContain('takeaways');
    expect(ids(buildSlides(insight({ findings: [] }), 0))).not.toContain('takeaways');
  });

  it('numbers slides and gives each a progress label', () => {
    const slides = buildSlides(insight(), 1);
    expect(slides[2]).toEqual({ id: 'changes', title: 'What changed', n: 3 });
    expect(slides.at(-1)).toEqual({ id: 'takeaways', title: 'Next steps', n: 10 });
  });
});

describe('resolveIndex', () => {
  const slides = buildSlides(insight(), 1);
  const fewer = slides.filter((s) => s.id !== 'apps' && s.id !== 'teams');

  it('follows the current slide by id when the set changes', () => {
    expect(resolveIndex(slides, 'when', 6)).toBe(6);
    expect(resolveIndex(fewer, 'when', 6)).toBe(5);
  });

  it('clamps the last index when the current slide disappears', () => {
    expect(resolveIndex(fewer, 'teams', 8)).toBe(7);
    expect(resolveIndex(buildSlides(null), 'teams', 8)).toBe(0);
  });
});

describe('headlines', () => {
  it('states the total and its change against the comparison', () => {
    expect(slideHeadline('headline', insight())).toBe('150 tickets, down 6% on the previous week');
  });

  it('never invents a change when there is no comparison', () => {
    const none = insight({ totals: { ...insight().totals, delta_pct: { total: null, issues: null, enquiries: null } } });
    expect(slideHeadline('headline', none)).toBe('150 tickets');
  });

  it('explains an empty period instead of showing a bare zero', () => {
    const empty = insight({
      period: period({ date_from: '2026-09-21', date_to: '2026-09-27', partial: true }),
      totals: { ...insight().totals, total: 0 },
    });
    expect(slideHeadline('headline', empty)).toBe('No tickets between 21 and 27 Sep 2026');
  });

  it('names the busiest bucket, top topic, application, weekday, team and resolution median', () => {
    const i = insight();
    expect(slideHeadline('volume', i)).toBe('Busiest day: Mon 6 with 30 tickets');
    expect(slideHeadline('topics', i)).toBe('Email Issue led with 11 tickets (7.5%)');
    expect(slideHeadline('apps', i)).toBe('Excel was named most often: 8 tickets');
    expect(slideHeadline('when', i)).toBe('Monday carried 90% of tickets');
    expect(slideHeadline('teams', i)).toBe('IT handled 90 of 150 assigned tickets (60%)');
    expect(slideHeadline('resolution', i)).toBe('Half of resolved tickets were closed within 16.5 h');
  });

  it('counts what changed in words', () => {
    expect(slideHeadline('changes', insight())).toBe('Two things stood out');
    expect(slideHeadline('changes', insight({ findings: [finding('a', 'A')] }))).toBe('One thing stood out');
  });

  it('leads with the actions when the AI summary is all there is to take away', () => {
    expect(slideHeadline('takeaways', insight({ findings: [] }), 'topics', 3)).toBe('What to do next');
  });

  it('shares teams over the assigned tickets, leaving walk-ups out', () => {
    const i = insight({ teams: [rankRow('IT', 120), rankRow('Network', 180)], totals: { ...insight().totals, total: 700 } });
    expect(slideHeadline('teams', i)).toBe('IT handled 120 of 300 assigned tickets (40%)');
    expect(teamView(i).unassigned).toBe(400);
    expect(teamView(i).rows.map((r) => r.share)).toEqual([40, 60]);
  });

  it('uses the families headline when topics are grouped', () => {
    expect(slideHeadline('topics', insight(), 'families')).toBe('Accounts & Access led with 38 tickets (10%)');
  });
});

describe('copy helpers', () => {
  it('phrases the comparison for weeks, months and year on year', () => {
    expect(comparisonPhrase(period())).toBe('the previous week');
    expect(comparisonPhrase(period({ days: 31, label: 'Jul 2026' }))).toBe('the previous month');
    expect(comparisonPhrase(period({ days: 90, label: '1 Apr – 29 Jun 2026' }))).toBe('the previous period');
    expect(comparisonPhrase(period({ compare: 'yoy' }))).toBe('the same week last year');
    expect(comparisonPhrase(period({ compare: 'yoy', days: 365, label: 'x' }))).toBe('the same period last year');
  });

  it('formats durations in hours under two days, else days', () => {
    expect(durationText(16.5)).toBe('16.5 h');
    expect(durationText(96)).toBe('4 days');
    expect(durationText(60)).toBe('2.5 days');
  });

  it('stamps data-through dates for the datasets in scope', () => {
    expect(dataThroughText(period(), '')).toBe('Walk-ups through 12 Jul 2026, Incidents through 13 Jul 2026');
    expect(dataThroughText(period(), 'incident')).toBe('Incidents through 13 Jul 2026');
    const noWalkups = period({ data_through: { interaction: null, incident: '2026-07-13' } });
    expect(dataThroughText(noWalkups, '')).toBe('No walk-up data, Incidents through 13 Jul 2026');
  });
});

describe('titleLines', () => {
  it('splits a week label into the week and its dates', () => {
    expect(titleLines('Week 28, 6-12 Jul 2026', 'last-week', 4)).toEqual({ main: 'Week 28', sub: '6-12 Jul 2026', long: false });
  });

  it('keeps a short label whole', () => {
    expect(titleLines('Jul 2026', 'last-month', 4)).toEqual({ main: 'Jul 2026', sub: '', long: false });
  });

  it('names a long range by its preset and puts the dates underneath', () => {
    expect(titleLines('Oct 2025 – Sep 2026', 'last-12m', 4)).toEqual({
      main: 'Last 12 months', sub: 'Oct 2025 – Sep 2026', long: false,
    });
    expect(titleLines('Apr 2025 to Mar 2026', 'last-fy', 4).main).toBe('Last FY (Apr to Mar)');
    expect(titleLines('Dec 2024 to Nov 2025', 'last-fy', 12).main).toBe('Last FY (Dec to Nov)');
  });

  it('sets a long custom range smaller so a date never breaks across lines', () => {
    expect(titleLines('3 Feb 2026 – 19 Mar 2026', 'custom', 4)).toEqual({ main: '3 Feb 2026 – 19 Mar 2026', sub: '', long: true });
  });
});

describe('partialNote', () => {
  const series = (flags: boolean[]) =>
    flags.map((partial, k) => point(`2026-07-0${k + 6}`, `Day ${k + 1}`, 5, { partial }));

  it('names the incomplete buckets (cut by the period or the data) so the note does not rely on seeing a hatch', () => {
    expect(partialNote(insight({ series: series([false, true]) }))).toBe('Day 2 is an incomplete day');
    expect(partialNote(insight({ series: series([true, false, true, true]) }))).toBe(
      'Day 1, Day 3 and Day 4 are incomplete days',
    );
  });

  it('counts them when there are too many to name, and is null when the data covers every bucket', () => {
    expect(partialNote(insight({ series: series([true, true, true, true]) }))).toBe('4 days are incomplete (hatched)');
    expect(partialNote(insight({ series: series([false, false]) }))).toBeNull();
  });
});

describe('partialPeriodText', () => {
  it('explains a partly covered period with the stale finding, or a plain caveat', () => {
    const partial = period({ partial: true });
    const stale = finding('s', 'No incident data after 13 Jul. Upload the latest export', { kind: 'stale', severity: 'warn' });
    expect(partialPeriodText(insight({ period: partial, findings: [stale] }))).toBe(stale.text);
    expect(partialPeriodText(insight({ period: partial, findings: [] }))).toBe('Part of this period is not covered by the uploaded data yet.');
    expect(partialPeriodText(insight({ period: period({ partial: false }) }))).toBeNull();
  });
});

describe('weekdayTotals', () => {
  it('sums each weekday and its share, flagging the busiest', () => {
    const days = weekdayTotals(insight().heatmap);
    expect(days.length).toBe(7);
    expect(days[0]).toEqual({ day: 'Mon', name: 'Monday', total: 36, share: 90, busiest: true });
    expect(days[2]).toEqual({ day: 'Wed', name: 'Wednesday', total: 4, share: 10, busiest: false });
  });

  it('has no busiest day and no NaN for an empty heatmap', () => {
    const empty = weekdayTotals({ cells: Array.from({ length: 7 }, () => Array(24).fill(0)), max: 0 });
    expect(empty.every((d) => d.share === 0 && !d.busiest)).toBeTrue();
  });
});

describe('datasetSplit', () => {
  it('splits walk-ups and incidents for scope All when both have data in the period', () => {
    expect(datasetSplit(insight(), '')).toEqual({ kind: 'split', walkups: 50, incidents: 100 });
  });

  it('does not fake a 100/0 split when one dataset has no data for the period', () => {
    const i = insight({
      period: period({ data_through: { interaction: null, incident: '2026-07-13' } }),
      totals: { ...insight().totals, by_dataset: { interaction: 0, incident: 150 } },
    });
    expect(datasetSplit(i, '')).toEqual({ kind: 'single', note: 'Incidents only: no walk-up data for this period' });
  });

  it('has no split for a single-dataset scope', () => {
    expect(datasetSplit(insight(), 'incident')).toBeNull();
  });
});

describe('keyAction', () => {
  it('maps the presenter keys', () => {
    expect(keyAction('ArrowRight', false)).toEqual({ type: 'next' });
    expect(keyAction(' ', false)).toEqual({ type: 'next' });
    expect(keyAction('PageDown', false)).toEqual({ type: 'next' });
    expect(keyAction('ArrowLeft', false)).toEqual({ type: 'prev' });
    expect(keyAction('PageUp', false)).toEqual({ type: 'prev' });
    expect(keyAction('Home', false)).toEqual({ type: 'first' });
    expect(keyAction('End', false)).toEqual({ type: 'last' });
    expect(keyAction('3', false)).toEqual({ type: 'jump', index: 2 });
    expect(keyAction('0', false)).toBeNull();
    expect(keyAction('f', false)).toEqual({ type: 'fullscreen' });
    expect(keyAction('B', false)).toEqual({ type: 'blank' });
    expect(keyAction('n', false)).toEqual({ type: 'noise' });
    expect(keyAction('t', false)).toEqual({ type: 'theme' });
    expect(keyAction('d', false)).toEqual({ type: 'text' });
    expect(keyAction('?', false)).toEqual({ type: 'help' });
    expect(keyAction('Escape', false)).toEqual({ type: 'escape' });
    expect(keyAction('x', false)).toBeNull();
  });

  it('returns from a drill on arrows and Backspace instead of moving slides', () => {
    expect(keyAction('ArrowRight', true)).toEqual({ type: 'back' });
    expect(keyAction('ArrowLeft', true)).toEqual({ type: 'back' });
    expect(keyAction('Backspace', true)).toEqual({ type: 'back' });
    expect(keyAction('Backspace', false)).toBeNull();
    expect(keyAction('Escape', true)).toEqual({ type: 'escape' });
  });
});
