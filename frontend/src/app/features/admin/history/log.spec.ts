import { Entry } from './sentences';
import { Dated, byDay, cell, dated, matches, toCsv } from './log';

const entry = (at: string, over: Partial<Entry> = {}): Dated =>
  dated({ id: 1, at, kind: 'user', who: 'Ada Lim', what: "changed Kim's profile", changes: [{ field: 'Profile', before: 'Engineer', after: 'Head' }], note: '', ...over }, 'Asia/Singapore');

describe('the log of the history', () => {
  it('has the day and time of the organisation, not of the browser', () => {
    const e = entry('2026-12-28T16:30:00+00:00');
    expect([e.day, e.time]).toEqual(['2026-12-29', '00:30']);
  });

  it('groups by day, newest first', () => {
    const days = byDay([entry('2026-12-29T03:00:00Z'), entry('2026-12-29T02:00:00Z'), entry('2026-12-28T02:00:00Z'), entry('2026-12-20T02:00:00Z'), entry('2025-12-20T02:00:00Z')], '2026-12-29');
    expect(days.map((d) => [d.label, d.entries.length])).toEqual([['Today', 2], ['Yesterday', 1], ['Sunday 20 December', 1], ['Saturday 20 December 2025', 1]]);
  });

  it('searches the sentence, the kind and the values, and counts both days in', () => {
    const e = entry('2026-12-28T16:30:00Z');
    const all = { text: '', from: '', to: '' };
    expect(matches(e, { ...all, text: 'kim HEAD' })).toBeTrue();
    expect(matches(e, { ...all, text: 'kim leave' })).toBeFalse();
    expect(matches(e, { ...all, from: '2026-12-29', to: '2026-12-29' })).toBeTrue();
    expect(matches(e, { ...all, to: '2026-12-28' })).toBeFalse();
  });

  it('writes a CSV that no spreadsheet runs', () => {
    expect(['=1+1', '+1', '-1', '@a', ' =1', 'plain'].map(cell)).toEqual(["'=1+1", "'+1", "'-1", "'@a", "' =1", 'plain']);
    expect(cell('=HYPERLINK("x"),1')).toBe('"\'=HYPERLINK(""x""),1"');
    const lines = toCsv([entry('2026-12-28T16:30:00Z', { who: '=cmd' })]).split('\r\n');
    expect(lines[1]).toBe("2026-12-29,00:30,'=cmd,changed Kim's profile,People,Profile: Engineer to Head");
  });
});
