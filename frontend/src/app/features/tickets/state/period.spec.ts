import {
  DateRange,
  dayIn,
  isPresetKey,
  isoWeek,
  latestCompleteWeek,
  noWrapLabel,
  splitRangeLabel,
  mondayOf,
  presetFor,
  presets,
  rangeDays,
  rangeLabel,
  resolvePreset,
  stepRange,
  toIso,
} from './period';

const d = (s: string) => new Date(s + 'T12:00:00');

describe('period', () => {
  it('latest complete week is last Mon–Sun when data covers it', () => {
    expect(latestCompleteWeek(d('2026-10-03'), '2026-10-01')).toEqual({ from: '2026-09-21', to: '2026-09-27' });
  });
  it('falls back to the last fully covered week when data is stale', () => {
    expect(latestCompleteWeek(d('2026-10-03'), '2026-07-13')).toEqual({ from: '2026-07-06', to: '2026-07-12' });
  });
  it('labels a Mon–Sun week with its ISO week number', () => {
    expect(rangeLabel({ from: '2026-07-06', to: '2026-07-12' })).toBe('Week 28, 6-12 Jul 2026');
  });
  it('labels a whole month and all time', () => {
    expect(rangeLabel({ from: '2026-07-01', to: '2026-07-31' })).toBe('Jul 2026');
    expect(rangeLabel({ from: '', to: '' })).toBe('All time');
  });
  it('steps a week and a calendar month by their own length', () => {
    expect(stepRange({ from: '2026-07-06', to: '2026-07-12' }, -1)).toEqual({ from: '2026-06-29', to: '2026-07-05' });
    expect(stepRange({ from: '2026-07-01', to: '2026-07-31' }, -1)).toEqual({ from: '2026-06-01', to: '2026-06-30' });
  });
  it('financial year runs April to March', () => {
    expect(resolvePreset('fy', d('2026-10-03'), null, 4)).toEqual({ from: '2026-04-01', to: '2026-10-03' });
  });
  it('derives the preset from dates so the label never lies', () => {
    expect(presetFor({ from: '2026-09-21', to: '2026-09-27' }, d('2026-10-03'), '2026-10-01', 4)).toBe('last-week');
    expect(presetFor({ from: '2026-05-01', to: '2026-05-31' }, d('2026-10-03'), null, 4)).toBe('custom');
  });

  // beyond the brief: edges the views lean on
  it('latest complete week ignores a missing or future data-through date', () => {
    const lastWeek = { from: '2026-09-21', to: '2026-09-27' };
    expect(latestCompleteWeek(d('2026-10-03'), null)).toEqual(lastWeek);
    expect(latestCompleteWeek(d('2026-10-03'), '2026-12-31')).toEqual(lastWeek);
    expect(latestCompleteWeek(d('2026-10-03'), 'not-a-date')).toEqual(lastWeek);
  });
  it('a data-through Sunday counts that week as covered', () => {
    expect(latestCompleteWeek(d('2026-10-03'), '2026-07-12')).toEqual({ from: '2026-07-06', to: '2026-07-12' });
  });
  it('stale data resolves latest-week away from last-week', () => {
    expect(presetFor({ from: '2026-07-06', to: '2026-07-12' }, d('2026-10-03'), '2026-07-13', 4)).toBe('latest-week');
  });
  it('mondayOf and isoWeek handle Sundays and the year boundary', () => {
    expect(toIso(mondayOf(d('2026-09-27')))).toBe('2026-09-21');
    expect(isoWeek(d('2025-12-29'))).toEqual({ year: 2026, week: 1 });
    expect(isoWeek(d('2027-01-01'))).toEqual({ year: 2026, week: 53 });
  });
  it('labels weeks and ranges that cross a month or year', () => {
    expect(rangeLabel({ from: '2026-06-29', to: '2026-07-05' })).toBe('Week 27, 29 Jun to 5 Jul 2026');
    expect(rangeLabel({ from: '2025-12-29', to: '2026-01-04' })).toBe('Week 1, 29 Dec 2025 to 4 Jan 2026');
    expect(rangeLabel({ from: '2026-01-01', to: '2026-07-31' })).toBe('Jan to Jul 2026'); // whole months
    expect(rangeLabel({ from: '2025-10-01', to: '2026-09-30' })).toBe('Oct 2025 to Sep 2026');
    expect(rangeLabel({ from: '2026-01-03', to: '2026-07-31' })).toBe('3 Jan to 31 Jul 2026');
    expect(rangeLabel({ from: '2026-07-08', to: '2026-07-08' })).toBe('8 Jul 2026');
  });
  it('resolves the calendar presets', () => {
    const today = d('2026-10-03');
    expect(resolvePreset('this-week', today, null, 4)).toEqual({ from: '2026-09-28', to: '2026-10-03' });
    expect(resolvePreset('last-month', today, null, 4)).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(resolvePreset('qtd', today, null, 4)).toEqual({ from: '2026-10-01', to: '2026-10-03' });
    expect(resolvePreset('ytd', today, null, 4)).toEqual({ from: '2026-01-01', to: '2026-10-03' });
    expect(resolvePreset('last-12m', today, null, 4)).toEqual({ from: '2025-10-01', to: '2026-09-30' });
    expect(resolvePreset('fy', d('2026-02-10'), null, 4)).toEqual({ from: '2025-04-01', to: '2026-02-10' });
    // last FY: the whole of the FY before this one, so it compares with the FY before that
    expect(resolvePreset('last-fy', d('2026-10-03'), null, 4)).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(resolvePreset('last-fy', d('2026-02-10'), null, 4)).toEqual({ from: '2024-04-01', to: '2025-03-31' });
    // in April the last 12 months are the last FY: named as the FY
    expect(presetFor({ from: '2025-04-01', to: '2026-03-31' }, d('2026-04-15'), null, 4)).toBe('last-fy');
    expect(resolvePreset('all', today, null, 4)).toEqual({ from: '', to: '' });
  });
  it('steps multi-month ranges by whole months and leaves all time alone', () => {
    expect(stepRange({ from: '2025-10-01', to: '2026-09-30' }, 1)).toEqual({ from: '2026-10-01', to: '2027-09-30' });
    expect(stepRange({ from: '2026-01-31', to: '2026-01-31' }, 1)).toEqual({ from: '2026-02-01', to: '2026-02-01' });
    expect(stepRange({ from: '', to: '' }, -1)).toEqual({ from: '', to: '' });
  });
  it('counts days inclusively', () => {
    expect(rangeDays({ from: '2026-07-06', to: '2026-07-12' })).toBe(7);
    expect(rangeDays({ from: '', to: '' })).toBe(0);
  });
});

describe('the financial year', () => {
  const fy = (today: string, month: number): DateRange[] => [resolvePreset('fy', d(today), null, month), resolvePreset('last-fy', d(today), null, month)];
  const labels = (month: number): string[] => presets(month).map((p) => p.label);

  it('starts in the organisation\'s month, on either side of it', () => {
    expect(fy('2026-03-31', 4)).toEqual([{ from: '2025-04-01', to: '2026-03-31' }, { from: '2024-04-01', to: '2025-03-31' }]);
    expect(fy('2026-04-01', 4)).toEqual([{ from: '2026-04-01', to: '2026-04-01' }, { from: '2025-04-01', to: '2026-03-31' }]);
    expect(fy('2026-11-30', 12)).toEqual([{ from: '2025-12-01', to: '2026-11-30' }, { from: '2024-12-01', to: '2025-11-30' }]);
    expect(fy('2027-01-01', 12)).toEqual([{ from: '2026-12-01', to: '2027-01-01' }, { from: '2025-12-01', to: '2026-11-30' }]);
    // a year from March ends on the last day of February
    expect(fy('2028-02-29', 3)).toEqual([{ from: '2027-03-01', to: '2028-02-29' }, { from: '2026-03-01', to: '2027-02-28' }]);
    expect(fy('2028-03-01', 3)[1]).toEqual({ from: '2027-03-01', to: '2028-02-29' });
  });

  it('is named by its months', () => {
    expect(labels(4)).toEqual([
      'Latest week with data', 'This week', 'Last week', 'This month', 'Last month', 'Quarter to date', 'Year to date',
      'This FY (Apr to Mar)', 'Last FY (Apr to Mar)', 'Last 12 months', 'All time', 'Custom range',
    ]);
    expect(labels(12)).toContain('This FY (Dec to Nov)');
    expect(labels(7)).toContain('Last FY (Jul to Jun)');
  });

  it('is not offered when it is the calendar year, though an old link to it still opens', () => {
    expect(labels(1).filter((l) => l.includes('FY'))).toEqual([]);
    expect(labels(1).length).toBe(10);
    expect(isPresetKey('fy') && isPresetKey('last-fy') && isPresetKey('custom')).toBeTrue();
    expect(isPresetKey('nope')).toBeFalse();
    const [now, last] = fy('2026-10-03', 1);
    expect(now).toEqual({ from: '2026-01-01', to: '2026-10-03' });
    expect(last).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(presetFor(now, d('2026-10-03'), null, 1)).toBe('ytd');
    expect(presetFor(last, d('2026-10-03'), null, 1)).toBe('custom'); // never a preset the list lacks
    expect(presetFor(last, d('2026-01-15'), null, 1)).toBe('last-12m');
  });
});

describe('dayIn', () => {
  it('is the calendar day in the zone, whatever this browser\'s own', () => {
    const at = new Date('2026-06-30T23:30:00Z');
    expect(dayIn('Asia/Manila', at)).toBe('2026-07-01');
    expect(dayIn('America/New_York', at)).toBe('2026-06-30');
    expect(dayIn('Asia/Manila', new Date('2026-12-31T16:00:00Z'))).toBe('2027-01-01');
    expect(dayIn('Asia/Manila', new Date('2028-02-28T16:00:00Z'))).toBe('2028-02-29');
  });
  it('follows both London changes', () => {
    expect(dayIn('Europe/London', new Date('2026-03-28T23:30:00Z'))).toBe('2026-03-28');
    expect(dayIn('Europe/London', new Date('2026-03-29T23:30:00Z'))).toBe('2026-03-30');
    expect(dayIn('Europe/London', new Date('2026-10-24T23:30:00Z'))).toBe('2026-10-25');
    expect(dayIn('Europe/London', new Date('2026-10-25T23:30:00Z'))).toBe('2026-10-25');
  });
  it('does not depend on how a locale writes a date', () => {
    spyOnProperty(Intl.DateTimeFormat.prototype, 'format', 'get').and.returnValue(() => '7/1/2026');
    expect(dayIn('Asia/Manila', new Date('2026-06-30T23:30:00Z'))).toBe('2026-07-01');
  });
  it('falls back to this browser\'s day for a zone it does not know', () => {
    const now = new Date(2026, 9, 3, 12);
    expect(dayIn('Mars/Olympus', now)).toBe('2026-10-03');
  });
});

describe('period label display helpers', () => {
  it('breaks only at commas and "to"', () => {
    const out = noWrapLabel('Week 40, 28 Sep to 4 Oct 2026');
    expect(out).toBe('Week\u00a040, 28\u00a0Sep to 4\u00a0Oct\u00a02026');
    expect(noWrapLabel('21-27 Sep 2026')).toBe('21\u201127\u00a0Sep\u00a02026');
  });

  it('splits a week label into lead and detail', () => {
    expect(splitRangeLabel('Week 40, 28 Sep to 4 Oct 2026')).toEqual({ lead: 'Week 40', detail: '28 Sep to 4 Oct 2026' });
    expect(splitRangeLabel('Oct 2025 to Sep 2026')).toEqual({ lead: 'Oct 2025 to Sep 2026', detail: '' });
  });
});
