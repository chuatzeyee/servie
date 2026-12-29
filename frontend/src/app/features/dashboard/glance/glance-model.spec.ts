import { Facets, Insight, Sources } from '../../tickets/models';
import {
  backlogAria, backlogOf, backlogQueries, backlogTip, changeOf, changeRows, channelTile, dayCols, greeting, isOpenState,
  lastUploadText, openStateParams, sparkOf, topicRows, totalTile, weekLine,
} from './glance-model';

const WEEK = { from: '2026-09-28', to: '2026-10-04' };

function facets(states: [string, number][]): Facets {
  return { states: states.map(([label, count]) => ({ label, count })) } as unknown as Facets;
}

/** A made-up week, with what Glance reads of it. */
function insight(over: Partial<Insight> = {}): Insight {
  const base = {
    period: { date_from: WEEK.from, date_to: WEEK.to, granularity: 'day', prev_from: '2026-09-21', data_through: { interaction: '2026-10-05', incident: '2026-10-05' } },
    totals: {
      total: 492, hidden: 100, by_dataset: { interaction: 392, incident: 100 }, prev_from: '2026-09-21',
      prev: { total: 480, by_dataset: { interaction: 400, incident: 80 } },
      delta: { total: 12 }, delta_pct: { total: 2.5 },
      normal: { p10: 400, median: 500, p90: 600, status: 'within', weeks: 26 },
    },
    spark: [400, 450, 500, 550, 500, 700, 480, 492].map((total, i) => ({ key: `w${i}`, total })),
    series: [
      { key: '2026-09-28', label: 'Mon 28', total: 90, prev: 120, partial: false, gap: false },
      { key: '2026-09-30', label: 'Wed 30', total: 100, prev: 60, partial: false, gap: false },
      { key: '2026-10-04', label: 'Sun 4', total: 2, prev: null, partial: false, gap: false },
    ],
    topics: [
      { label: 'Account or Password', count: 200, prev: 180, delta: 20, share: 40 },
      { label: 'VPN or Remote Access', count: 40, prev: 70, delta: -30, share: 8 },
      { label: 'Email Issue', count: 20, prev: 5, delta: 15, share: 4 },
      { label: 'Access Rights', count: 4, prev: 0, delta: 4, share: 1 },
      { label: 'Network Connectivity', count: 15, prev: 40, delta: -25, share: 3 },
    ],
    findings: [
      { kind: 'riser', filter: { topic: 'Email Issue' } },
      { kind: 'new', filter: { topic: 'Access Rights' } },
      { kind: 'faller', filter: { topic: 'Network Connectivity' } },
      { kind: 'concentration', filter: { topic: 'Account or Password' } },
      { kind: 'riser', filter: { topic: 'Not In Topics' } },
    ],
  };
  return { ...base, ...over } as unknown as Insight;
}

describe('glance-model', () => {
  it('signs a change and colours it only from 5 percent', () => {
    expect(changeOf(2.5, 12, 'Week 39')).toEqual({ text: '+2.5%', tone: 'flat', spoken: 'up 2.5 percent, 12 more than Week 39' });
    expect(changeOf(-7.5, -30, 'Week 39').tone).toBe('down');
    expect(changeOf(25, 20, 'Week 39').tone).toBe('up');
    expect(changeOf(null, -3, 'Week 39')).toEqual({ text: '-3', tone: 'flat', spoken: '3 fewer than Week 39' });
    expect(changeOf(null, null, 'Week 39').text).toBe('');
  });

  it('builds the tickets tile with its tooltip and accessible name', () => {
    const t = totalTile(insight(), WEEK);
    expect(t.value).toBe(492);
    expect(t.change.text).toBe('+2.5%');
    expect(t.flag).toBe('');
    expect(t.tip.map((r) => [r.label, r.value, r.to ?? ''])).toEqual([
      ['Week 40', '492', ''], ['Week 39', '480', ''], ['Normal range', '400', '600'], ['Alerts and facilities left out', '100', ''],
    ]);
    expect(t.aria).toBe('Tickets: 492, up 2.5 percent, 12 more than Week 39. Normal range 400 to 600. Open the Brief.');
    expect(t.params['scope']).toBe('all');
  });

  it('takes a channel trend and range from its own insight, and says when it left the normal range', () => {
    const own = insight({ totals: { normal: { p10: 70, median: 80, p90: 90, status: 'above', weeks: 26 } } as never });
    const t = channelTile(insight(), 'incident', WEEK, own);
    expect(t.value).toBe(100);
    expect(t.change.text).toBe('+25.0%');
    expect(t.flag).toBe('Above normal');
    expect(t.spark).not.toBeNull();
    expect(t.params['scope']).toBe('incident');
    expect(channelTile(insight(), 'interaction', WEEK, null).spark).toBeNull();
  });

  it('shows no figure for a channel with no data in the week', () => {
    const late = insight({ period: { ...insight().period, data_through: { interaction: '2026-09-20', incident: '2026-10-05' } } as never });
    const t = channelTile(late, 'interaction', WEEK, null);
    expect(t.value).toBeNull();
    expect(t.change.text).toBe('');
    expect(t.aria).toContain('no data uploaded for Week 40');
  });

  it('scales a sparkline to its own range and ends on the shown week', () => {
    const s = sparkOf([10, 20, 30])!;
    expect(s.d.startsWith('M0.00,')).toBeTrue();
    expect(s.d).toContain('100.00,3.00');
    expect(s.end).toBeCloseTo(8.3, 1);
    expect(sparkOf([5])).toBeNull();
    expect(sparkOf([7, 7, 7])!.end).toBe(50);
  });

  it('asks /facets for the backlog by age', () => {
    const q = backlogQueries(new Date(2026, 9, 9));
    expect(q.interaction).toEqual({ scope: 'interaction', date_from: '', date_to: '2026-10-09', noise: 'hide' });
    expect(q.overWeek.date_to).toBe('2026-10-01');
    expect(q.overMonth.date_to).toBe('2026-09-08');
  });

  it('counts open states only and merges them across channels', () => {
    expect(isOpenState('On Hold')).toBeTrue();
    expect(isOpenState('Closed Complete')).toBeFalse();
    expect(isOpenState('Canceled')).toBeFalse();
    expect(isOpenState('')).toBeFalse();
    const b = backlogOf({
      interaction: facets([['Closed Complete', 900], ['On Hold', 30], ['New', 10], ['Work in Progress', 10]]),
      incident: facets([['Closed', 800], ['Resolved', 30], ['On Hold', 80], ['In Progress', 60], ['New', 10]]),
      overWeek: facets([['On Hold', 80], ['In Progress', 40], ['New', 5], ['Work in Progress', 5], ['Closed', 5]]),
      overMonth: facets([['On Hold', 20], ['In Progress', 15], ['New', 3], ['Work in Progress', 2]]),
    });
    expect(b.open).toBe(200);
    expect(b.byDataset).toEqual({ interaction: 50, incident: 150 });
    expect([b.overWeek, b.overMonth]).toEqual([130, 40]);
    expect(b.states).toEqual([
      { label: 'On Hold', count: 110 }, { label: 'In Progress', count: 60 }, { label: 'New', count: 20 }, { label: 'Work in Progress', count: 10 },
    ]);
    expect(backlogTip(b, '5 Oct').map((r) => r.value)).toEqual(['150', '50', '130', '40', '5 Oct']);
    expect(backlogAria(b, '5 Oct')).toContain('200 tickets still open at the last upload on 5 Oct, 40 of them for over a month');
  });

  it('opens one open state in Explore across all time, oldest first', () => {
    const p = openStateParams('On Hold');
    expect(p['state']).toBe('On Hold');
    expect(p['sort']).toBe('opened');
    expect(p['preset']).toBe('all');
    expect(p['from']).toBeUndefined();
  });

  it('dates the last upload from the latest upload time', () => {
    const src = { datasets: [
      { last: '2026-10-05', last_upload_at: '2026-10-05T06:00:00+00:00' },
      { last: '2026-10-02', last_upload_at: '2026-10-03T01:00:00+00:00' },
    ] } as unknown as Sources;
    expect(lastUploadText(src)).toBe('5 Oct');
    expect(lastUploadText({ datasets: [{ last: '2026-10-02', last_upload_at: null }] } as unknown as Sources)).toBe('2 Oct');
    expect(lastUploadText(null)).toBe('');
  });

  it('lists what changed from the movers joined to their topics', () => {
    const rows = changeRows(insight(), WEEK);
    expect(rows.map((r) => [r.topic, r.count, r.text, r.tone])).toEqual([
      ['Email Issue', 20, '+15', 'up'], ['Access Rights', 4, 'New', 'up'], ['Network Connectivity', 15, '-25', 'down'],
    ]);
    expect(rows.map((r) => r.word)).withContext("only 'New' is a word, set in Inter").toEqual([false, true, false]);
    expect(rows[1].aria).toBe('Access Rights: 4 tickets, none in Week 39. Explore them.');
    expect(rows[0].params['topic']).toBe('Email Issue');
  });

  it('ranks four top topics with bars relative to the first', () => {
    const rows = topicRows(insight(), WEEK);
    expect(rows.length).toBe(4);
    expect(rows[0].width).toBe(100);
    expect(rows[1].width).toBeCloseTo(20, 1);
  });

  it('leaves the topics What changed shows out of Top topics, so no figure appears twice', () => {
    const topic = (label: string, count: number, prev: number) => ({ label, count, prev, delta: count - prev, share: 0 });
    const busy = insight({
      topics: [
        topic('VPN or Remote Access', 120, 20), topic('Network Connectivity', 110, 10), topic('Account or Password', 100, 105),
        topic('Software or Application Issue', 40, 38), topic('Hardware Issue', 30, 28), topic('Email Issue', 10, 8),
      ],
      findings: [
        { kind: 'riser', filter: { topic: 'Network Connectivity' } },
        { kind: 'riser', filter: { topic: 'VPN or Remote Access' } },
      ],
    } as never);
    const changes = changeRows(busy, WEEK).map((r) => r.topic);
    expect(changes).toEqual(['Network Connectivity', 'VPN or Remote Access']);
    const top = topicRows(busy, WEEK, changes);
    expect(top.map((r) => r.label)).toEqual(['Account or Password', 'Software or Application Issue', 'Hardware Issue', 'Email Issue']);
    expect(top[0].width).toBe(100);
    expect(top.some((r) => changes.includes(r.label))).toBeFalse();
  });

  it('draws each day against the same weekday a week before', () => {
    const cols = dayCols(insight());
    expect(cols[0]).toEqual(jasmine.objectContaining({ dow: 'Mon', dnum: '28', total: 90, h: 75, ph: 100 }));
    expect(cols[1].aria).toBe('Wed 30: 100 tickets, 60 in Week 39. Open this day in the Brief.');
    expect(cols[2].ph).toBeNull();
    expect(cols[0].params['from']).toBe('2026-09-28');
    expect(cols[0].params['to']).toBe('2026-09-28');
  });

  it('greets by the hour and names the week once', () => {
    expect([greeting(9), greeting(12), greeting(18)]).toEqual(['Good morning', 'Good afternoon', 'Good evening']);
    expect(weekLine(WEEK, '2026-09-21')).toBe('Week 40, 28 Sep to 4 Oct, compared with Week 39');
    expect(weekLine(WEEK, null)).toBe('Week 40, 28 Sep to 4 Oct');
    expect(weekLine({ from: '2026-09-21', to: '2026-09-27' }, '2026-09-14')).toBe('Week 39, 21 to 27 Sep, compared with Week 38');
  });
});
