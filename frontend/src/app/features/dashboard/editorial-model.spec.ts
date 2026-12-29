import { makeInsight, rank } from '../tickets/brief/testing';
import { Finding, Insight, Sources } from '../tickets/models';
import { ChangeWords, bandText, changeRows, changeWords, channelFacts, dataLine, greetingFor, headlineClauses } from './editorial-model';
import { Run, plain } from './text-runs';

const BANNED = /[–—·…←-⇿]/;
const WEEK = { from: '2026-07-06', to: '2026-07-12' };
const MONDAY_AFTER = new Date(2026, 6, 14); // Tue 14 Jul: Week 28 is last week

function withTotals(over: Partial<Insight['totals']>): Insight {
  const ins = makeInsight();
  return { ...ins, totals: { ...ins.totals, ...over } };
}

/** The figures in a run list, in order. */
const figs = (text: readonly Run[]): string[] => text.filter((r) => r.fig).map((r) => r.text);

function finding(kind: Finding['kind'], topic: string | null, text = `${topic} finding`, severity: Finding['severity'] = 'notable'): Finding {
  return { id: `${kind}:${topic}`, kind, severity, text, filter: topic ? { topic } : null };
}

describe('editorial-model', () => {
  it('greets by the local hour', () => {
    expect(greetingFor(8)).toBe('Good morning');
    expect(greetingFor(12)).toBe('Good afternoon');
    expect(greetingFor(19)).toBe('Good evening');
  });

  it('says a change in words: whole percent from a base of 20, else the count', () => {
    const said = (c: ChangeWords) => [plain(c.text), c.dir];
    expect(said(changeWords(510, 500, 2))).toEqual(['2% more', 'up']);
    expect(said(changeWords(470, 500))).toEqual(['6% fewer', 'down']);
    expect(said(changeWords(100, 100.5))).toEqual(['about the same', 'flat']);
    expect(said(changeWords(19, 5))).toEqual(['14 more', 'up']);
    expect(said(changeWords(5, 5))).toEqual(['about the same', 'flat']);
    expect(said(changeWords(5, null))).toEqual(['', 'none']);
  });

  it('marks the figure of a change, so it is set in the figure face', () => {
    expect(changeWords(470, 500).text).toEqual([{ text: '6%', fig: true }, { text: ' fewer', fig: false }]);
    expect(figs(changeWords(1240, 5).text)).toEqual(['1,235']);
    expect(figs(changeWords(5, 5).text)).toEqual([]);
  });

  it('builds the week sentence from the change and the usual range', () => {
    const clauses = headlineClauses(makeInsight(), WEEK, MONDAY_AFTER);
    expect(clauses.map((c) => plain(c.text))).toEqual(['tickets last week,', '25% more than the week before', 'and within the usual range.']);
    expect(clauses.map((c) => figs(c.text))).toEqual([[], ['25%'], []]);
  });

  it('colours only an above-range clause, and names an older week', () => {
    const ins = withTotals({ normal: { p10: 10, median: 20, p90: 30, status: 'above', weeks: 26 } });
    const clauses = headlineClauses(ins, WEEK, new Date(2026, 6, 22));
    expect(plain(clauses[0].text)).toBe('tickets in Week 28,');
    expect(figs(clauses[0].text)).withContext('a week name is a label, not a figure').toEqual([]);
    expect([plain(clauses[2].text), clauses[2].tone]).toEqual(['and above the usual range.', 'warn']);
    expect(clauses.slice(0, 2).every((c) => c.tone === '')).toBeTrue();
  });

  it('drops clauses it has no data for', () => {
    const bare = withTotals({ prev: null, normal: null, total: 1 });
    expect(headlineClauses(bare, WEEK, MONDAY_AFTER).map((c) => [plain(c.text), c.tone])).toEqual([['ticket last week.', '']]);
    const flat = withTotals({ total: 80, delta_pct: { total: 0.4, issues: null, enquiries: null }, normal: null });
    expect(headlineClauses(flat, WEEK, MONDAY_AFTER).map((c) => plain(c.text))).toEqual(['tickets last week,', 'about the same as the week before.']);
  });

  it('states the two channels and colours only a notable change', () => {
    const ins = withTotals({
      by_dataset: { interaction: 470, incident: 140 },
      prev: { ...makeInsight().totals.prev!, by_dataset: { interaction: 500, incident: 100 } },
    });
    const [walkups, incidents] = channelFacts(ins);
    expect([walkups.value, walkups.noun, plain(walkups.change), walkups.tone]).toEqual([470, 'walk-ups', '6% fewer', '']);
    expect([incidents.value, incidents.noun, plain(incidents.change), incidents.tone]).toEqual([140, 'incidents', '40% more', 'up']);
    expect([figs(walkups.change), figs(incidents.change)]).toEqual([['6%'], ['40%']]);
    expect(incidents.aria).toBe('140 incidents, 40% more than the week before. Open the Brief for incidents');
    const small = channelFacts(withTotals({ by_dataset: { interaction: 1, incident: 9 }, prev: null }));
    expect([small[0].noun, small[0].change, small[1].tone]).toEqual(['walk-up', [], '']);
  });

  it('turns findings into topic rows and leaves out what the sentence already says', () => {
    const topics = [rank('Email Issue', 20, { prev: 5 }), rank('Access Rights', 4, { prev: 0 }), rank('Network Connectivity', 15, { prev: 40 }), rank('Account or Password', 200, { share: 40 })];
    const rows = changeRows([
      finding('volume', null, 'Tickets up 25% on the previous week (100 vs 80)'),
      finding('normal', null, 'Volume above normal'),
      finding('stale', null, 'Walk-ups end 2 Oct'),
      finding('riser', 'Email Issue'),
      finding('new', 'Access Rights'),
      finding('faller', 'Network Connectivity'),
      finding('concentration', 'Account or Password'),
      finding('busiest_day', null, 'Monday was the busiest day', 'warn'),
      finding('riser', 'Gone Topic', 'Gone Topic rose to 9 (+5)'),
    ], topics);
    expect(rows.map((r) => [r.label, r.count, plain(r.note)])).toEqual([
      ['Email Issue', 20, 'up from 5'],
      ['Access Rights', 4, 'new this week'],
      ['Network Connectivity', 15, 'down from 40'],
      ['Account or Password', 200, '40% of tickets'],
      ['Monday was the busiest day', null, ''],
      ['Gone Topic rose to 9 (+5)', null, ''],
    ]);
    expect(rows.map((r) => figs(r.note))).toEqual([['5'], [], ['40'], ['40%'], [], []]);
    expect(rows[0].aria).toBe('Email Issue: 20, up from 5. Open in Explore');
    expect(rows[4].warn).toBeTrue();
    expect(rows[4].aria).toBe('Monday was the busiest day');
    expect(rows[5].filter).toEqual({ topic: 'Gone Topic' });
  });

  it('says how far the data reaches in one short line', () => {
    const src = (a: string | null, b: string | null) =>
      ({ datasets: [{ dataset: 'interaction', last: a }, { dataset: 'incident', last: b }] }) as unknown as Sources;
    expect(dataLine(src('2026-10-05', '2026-10-05T08:00:00'))).toBe('Data to 5 Oct');
    expect(dataLine(src('2026-10-02', '2026-10-05'))).toBe('Walk-ups to 2 Oct, incidents to 5 Oct');
    expect(dataLine(src(null, '2026-10-05'))).toBe('Incidents to 5 Oct');
    expect(dataLine(src(null, null))).toBe('No data yet');
    expect(dataLine(null)).toBe('No data yet');
  });

  it('describes the band and never uses banned punctuation', () => {
    const band = bandText({ p10: 400, median: 500, p90: 1600, status: 'within', weeks: 26 });
    expect(plain(band)).toBe('The band is the usual range, 400 to 1,600.');
    expect(figs(band)).toEqual(['400', '1,600']);
    expect(bandText(null)).toEqual([]);
    const all = [
      ...headlineClauses(makeInsight(), WEEK, MONDAY_AFTER).map((c) => plain(c.text)),
      ...channelFacts(makeInsight()).map((f) => f.aria),
      ...changeRows(makeInsight().findings, makeInsight().topics).map((r) => r.aria),
    ];
    expect(all.filter((t) => BANNED.test(t))).toEqual([]);
  });
});
