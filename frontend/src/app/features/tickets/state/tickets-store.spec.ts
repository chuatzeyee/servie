import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '../../../core/auth.service';
import { OrgProfileService } from '../../../core/org-profile.service';
import { InsightQuery } from '../models';
import { DeckNarrative } from '../present/deck-narrative';
import { latestCompleteWeek, toIso } from './period';
import {
  TICKETS_CLOCK,
  TicketsStore,
  ViewState,
  fromQueryParams,
  provideTicketsStore,
  toQueryParams,
} from './tickets-store';

const today = new Date('2026-10-03T12:00:00');

const base: ViewState = {
  scope: 'interaction',
  from: '2026-07-06',
  to: '2026-07-12',
  compare: 'yoy',
  noise: 'show',
  filters: { topic: 'Printer Issue', application: 'Payroll', kind: 'Issue', department: 'HQ' },
  q: 'toner',
  sort: 'number',
  page: 3,
  limit: 100,
};

describe('tickets-store URL mapping', () => {
  it('round-trips a full view state', () => {
    expect(fromQueryParams(toQueryParams(base), today, null, 4)).toEqual(base);
  });

  it('writes walk-ups as scope=walkup and reads it back as interaction', () => {
    const params = toQueryParams(base);
    expect(params['scope']).toBe('walkup');
    expect(fromQueryParams({ scope: 'walkup' }, today, null, 4).scope).toBe('interaction');
    expect(fromQueryParams({ scope: 'incident' }, today, null, 4).scope).toBe('incident');
    expect(toQueryParams({ ...base, scope: '' })['scope']).toBe('all');
    expect(fromQueryParams({ scope: 'all' }, today, null, 4).scope).toBe('');
  });

  it('uses the short URL names for explore filters', () => {
    const params = toQueryParams(base);
    expect(params['app']).toBe('Payroll');
    expect(params['dept']).toBe('HQ');
    expect(params['application']).toBeUndefined();
  });

  it('omits empty filters and default explore params', () => {
    const params = toQueryParams({
      ...base,
      filters: { topic: '', team: undefined, kind: '' },
      q: '',
      sort: '-opened',
      page: 1,
      limit: 50,
    });
    expect(params).toEqual({
      scope: 'walkup',
      from: '2026-07-06',
      to: '2026-07-12',
      compare: 'yoy',
      noise: 'show',
    });
  });

  it('applies defaults when the URL is empty: latest complete week with data', () => {
    expect(fromQueryParams({}, today, '2026-07-13', 4)).toEqual({
      scope: '',
      from: '2026-07-06',
      to: '2026-07-12',
      compare: 'prev',
      noise: 'hide',
      filters: {},
      q: '',
      sort: '-opened',
      page: 1,
      limit: 50,
    });
  });

  it('defaults to the last calendar week when sources are unknown', () => {
    const v = fromQueryParams({}, today, null, 4);
    expect([v.from, v.to]).toEqual(['2026-09-21', '2026-09-27']);
  });

  it('represents all time as preset=all and reads it back', () => {
    const params = toQueryParams({ ...base, from: '', to: '' });
    expect(params['preset']).toBe('all');
    expect(params['from']).toBeUndefined();
    const v = fromQueryParams(params, today, null, 4);
    expect([v.from, v.to]).toEqual(['', '']);
  });

  it('resolves a preset param when no dates are given, dates win otherwise', () => {
    expect(fromQueryParams({ preset: 'last-month' }, today, null, 4).from).toBe('2026-09-01');
    expect(fromQueryParams({ preset: 'last-month', from: '2026-01-05', to: '2026-01-11' }, today, null, 4).from).toBe(
      '2026-01-05',
    );
  });

  it('rejects junk values and falls back to defaults', () => {
    const v = fromQueryParams(
      { scope: 'x', compare: 'z', noise: 'loud', kind: 'Bug', sort: 'evil', page: '-2', limit: '9999', from: '2026-02-30' },
      today,
      null,
      4,
    );
    expect(v.scope).toBe('');
    expect(v.compare).toBe('prev');
    expect(v.noise).toBe('hide');
    expect(v.filters).toEqual({});
    expect(v.sort).toBe('-opened');
    expect(v.page).toBe(1);
    expect(v.limit).toBe(200);
    expect([v.from, v.to]).toEqual(['2026-09-21', '2026-09-27']);
  });

  it('swaps a reversed range', () => {
    const v = fromQueryParams({ from: '2026-07-12', to: '2026-07-06' }, today, null, 4);
    expect([v.from, v.to]).toEqual(['2026-07-06', '2026-07-12']);
  });
});

@Component({ standalone: true, template: '' })
class ViewStub {
  readonly store = inject(TicketsStore);
}

/** Another SVCLand page, outside the Ticket Analyser. */
@Component({ standalone: true, template: '' })
class ElsewhereStub {}

describe('TicketsStore loading', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let now: Date;

  const ok = <T>(data: T) => ({ success: true, data, error: null });
  const insightCalls = () => http.match((r) => r.url === '/api/tickets/insight');

  async function open(url: string): Promise<TicketsStore> {
    const view = await harness.navigateByUrl(url, ViewStub);
    TestBed.flushEffects();
    return view.store;
  }

  const org = signal({ timezone: '', fy_start_month: 4 });

  beforeEach(async () => {
    now = new Date();
    // the tests below write local times: the organisation is where this browser is
    org.set({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, fy_start_month: 4 });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          {
            path: 'tickets',
            providers: provideTicketsStore('shell'),
            children: [
              { path: 'brief', component: ViewStub },
              { path: 'explore', component: ViewStub },
            ],
          },
          { path: 'tickets/present', providers: provideTicketsStore('deck'), component: ViewStub },
          { path: 'home', component: ElsewhereStub },
        ]),
        { provide: TICKETS_CLOCK, useValue: () => now },
        { provide: AuthService, useValue: { can: () => true } },
        { provide: OrgProfileService, useValue: { profile: org } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => http.verify());

  it('waits for sources, then loads the latest complete week with data', async () => {
    const store = await open('/tickets/brief');
    expect(insightCalls().length).toBe(0);
    http.expectOne('/api/tickets/sources').flush(
      ok({ datasets: [{ dataset: 'incident', last: '2026-07-13T09:00:00', gaps: [], rows: 10 }], batches: [] }),
    );
    TestBed.flushEffects();
    const [req] = insightCalls();
    expect(req.request.params.get('date_from')).toBe('2026-07-06');
    expect(req.request.params.get('date_to')).toBe('2026-07-12');
    expect(req.request.params.has('scope')).toBeFalse(); // '' is omitted
    expect(store.dataThrough()).toBe('2026-07-13');
    req.flush(ok({ totals: { total: 5 } }));
    expect(store.overview()?.totals.total).toBe(5);
  });

  it('degrades when sources fail: calendar last week, and an insight error can be retried', async () => {
    const store = await open('/tickets/brief');
    http.expectOne('/api/tickets/sources').flush({ detail: 'Not Found' }, { status: 404, statusText: 'Not Found' });
    TestBed.flushEffects();
    expect(store.sourcesError()).toBe('Not Found');
    expect(store.range()).toEqual(latestCompleteWeek(store.today(), null));
    insightCalls()[0].flush({ success: false, data: null, error: 'Boom' }, { status: 500, statusText: 'Error' });
    expect(store.overviewError()).toBe('Boom');
    expect(store.overview()).toBeNull();
    store.retry();
    TestBed.flushEffects();
    // the retried insight waits until the retried sources settle
    expect(insightCalls().length).toBe(0);
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    const retried = insightCalls();
    expect(retried.length).toBe(1);
    retried[0].flush(ok({ totals: { total: 0 } }));
    expect(store.overviewError()).toBeNull();
  });

  it('debounces search into one URL write and loads explore rows', async () => {
    const store = await open('/tickets/explore?from=2026-07-06&to=2026-07-12');
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    insightCalls();
    http.expectOne((r) => r.url === '/api/tickets/facets');
    http.expectOne((r) => r.url === '/api/tickets/rows');
    store.patch({ q: 'to' });
    store.patch({ q: 'toner' });
    await new Promise((resolve) => setTimeout(resolve, 350));
    TestBed.flushEffects();
    expect(TestBed.inject(Router).url).toContain('q=toner');
    const rows = http.expectOne((r) => r.url === '/api/tickets/rows');
    expect(rows.request.params.get('q')).toBe('toner');
    rows.flush({ ...ok([]), meta: { total: 0, page: 1, limit: 50 } });
    expect(store.rows()).toEqual({ rows: [], total: 0, page: 1, limit: 50 });
  });

  it('a shell store idles while the deck is open', async () => {
    await open('/tickets/brief');
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    insightCalls();
    await open('/tickets/present?from=2026-01-05&to=2026-01-11');
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    const calls = insightCalls();
    expect(calls.length).toBe(1); // the deck's own load only
    expect(calls[0].request.params.get('date_from')).toBe('2026-01-05');
  });

  it('moves "today" forward on navigation, so a long-lived session defaults to the new last week', async () => {
    now = new Date('2026-10-02T17:00:00'); // Friday
    const store = await open('/tickets/brief');
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    const [friday] = insightCalls();
    expect(friday.request.params.get('date_from')).toBe('2026-09-21');
    friday.flush(ok({ totals: { total: 1 } }));

    await harness.navigateByUrl('/home', ElsewhereStub);
    now = new Date('2026-10-05T09:00:00'); // the following Monday
    await harness.navigateByUrl('/tickets/brief', ViewStub);
    TestBed.flushEffects();
    expect(toIso(store.today())).toBe('2026-10-05');
    const [monday] = insightCalls();
    expect(monday.request.params.get('date_from')).toBe('2026-09-28');
    expect(monday.request.params.get('date_to')).toBe('2026-10-04');
    expect(store.preset()).toBe('last-week');
    monday.flush(ok({ totals: { total: 2 } }));
  });

  it("takes today from the organisation's zone, not this browser's", async () => {
    now = new Date('2026-06-30T23:30:00Z');
    org.set({ timezone: 'Asia/Manila', fy_start_month: 4 });
    const store = await open('/tickets/brief');
    http.expectOne('/api/tickets/sources');
    expect(toIso(store.today())).toBe('2026-07-01');
    org.set({ timezone: 'America/New_York', fy_start_month: 4 });
    expect(toIso(store.today())).toBe('2026-06-30');
    TestBed.flushEffects();
    http.match(() => true);
  });

  it('opens an old financial year link whatever month the year starts', async () => {
    now = new Date('2026-10-05T12:00:00Z');
    org.set({ timezone: 'UTC', fy_start_month: 1 });
    const store = await open('/tickets/brief?preset=last-fy');
    http.expectOne('/api/tickets/sources');
    expect(store.range()).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(store.preset()).toBe('custom');
    org.set({ timezone: 'UTC', fy_start_month: 12 });
    expect(store.range()).toEqual({ from: '2024-12-01', to: '2025-11-30' });
    expect(store.preset()).toBe('last-fy');
    TestBed.flushEffects();
    http.match(() => true);
  });

  for (const change of [{ timezone: 'Asia/Tokyo' }, { fy_start_month: 1 }]) {
    it(`drops the AI actions written before ${Object.keys(change)[0]} changed in Admin`, async () => {
      org.set({ timezone: 'Asia/Manila', fy_start_month: 4 });
      await open('/tickets/brief?from=2026-04-01&to=2026-09-30');
      const query: InsightQuery = { scope: '', date_from: '2026-04-01', date_to: '2026-09-30', compare: 'prev', noise: 'hide' };
      const narrative = TestBed.inject(DeckNarrative);
      narrative.remember({ query, analysis: { analysis: '## Next steps\n- Restock toner', provider: 'azure', generated_at: '' } });
      org.update((o) => ({ ...o })); // the same values, read again
      TestBed.flushEffects();
      expect(narrative.actionsFor(query)).toEqual(['Restock toner']);
      org.update((o) => ({ ...o, ...change }));
      TestBed.flushEffects();
      expect(narrative.actionsFor(query)).toEqual([]);
      http.match(() => true);
    });
  }

  it('asks again for the same period after the zone or the year is changed in Admin', async () => {
    const url = '/tickets/brief?from=2026-04-01&to=2026-09-30';
    await open(url);
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    insightCalls()[0].flush(ok({ totals: { total: 1 } }));

    await harness.navigateByUrl('/home', ElsewhereStub);
    org.update((o) => ({ ...o })); // the same values, read again: nothing to do
    TestBed.flushEffects();
    await harness.navigateByUrl(url, ViewStub);
    TestBed.flushEffects();
    expect(insightCalls().length).toBe(0);

    await harness.navigateByUrl('/home', ElsewhereStub);
    org.update((o) => ({ ...o, fy_start_month: 1 }));
    TestBed.flushEffects();
    expect(http.match(() => true).length).toBe(0); // idle until the page is open again
    await harness.navigateByUrl(url, ViewStub);
    TestBed.flushEffects();
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    expect(insightCalls().length).toBe(1);
  });

  it('refreshes "today" when the tab becomes visible and before applying a preset', async () => {
    now = new Date('2026-10-02T17:00:00');
    const store = await open('/tickets/brief?from=2026-09-21&to=2026-09-27');
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    insightCalls();
    now = new Date('2026-10-05T09:00:00');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(toIso(store.today())).toBe('2026-10-05');
    now = new Date('2026-10-06T09:00:00');
    store.applyPreset('last-week');
    await harness.fixture.whenStable();
    expect(toIso(store.today())).toBe('2026-10-06');
    expect(store.range()).toEqual({ from: '2026-09-28', to: '2026-10-04' });
    TestBed.flushEffects();
    insightCalls();
  });

  it('invalidate() re-runs every active load even for an unchanged query', async () => {
    const store = await open('/tickets/explore?from=2026-07-06&to=2026-07-12');
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    insightCalls()[0].flush(ok({ totals: { total: 1 } }));
    http.expectOne((r) => r.url === '/api/tickets/facets').flush(ok({ topics: [] }));
    http.expectOne((r) => r.url === '/api/tickets/rows').flush({ ...ok([]), meta: { total: 0, page: 1, limit: 50 } });
    store.invalidate();
    TestBed.flushEffects();
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    const [again] = insightCalls();
    expect(again.request.params.get('date_from')).toBe('2026-07-06');
    again.flush(ok({ totals: { total: 2 } }));
    http.expectOne((r) => r.url === '/api/tickets/facets').flush(ok({ topics: [] }));
    http.expectOne((r) => r.url === '/api/tickets/rows').flush({ ...ok([]), meta: { total: 0, page: 1, limit: 50 } });
    expect(store.overview()?.totals.total).toBe(2);
  });

  it('exposes a facets failure and retries only the failed load', async () => {
    const store = await open('/tickets/explore?from=2026-07-06&to=2026-07-12');
    http.expectOne('/api/tickets/sources').flush(ok({ datasets: [], batches: [] }));
    TestBed.flushEffects();
    insightCalls();
    const facets = http.expectOne((r) => r.url === '/api/tickets/facets');
    expect(store.facetsLoading()).toBeTrue();
    facets.flush({ success: false, data: null, error: 'Boom' }, { status: 500, statusText: 'Error' });
    http.expectOne((r) => r.url === '/api/tickets/rows').flush({ ...ok([]), meta: { total: 0, page: 1, limit: 50 } });
    expect(store.facetsError()).toBe('Boom');
    expect(store.facetsLoading()).toBeFalse();
    expect(store.facets()).toBeNull();
    store.retry();
    TestBed.flushEffects();
    http.expectNone((r) => r.url === '/api/tickets/rows');
    const retried = http.expectOne((r) => r.url === '/api/tickets/facets');
    expect(store.facetsError()).toBeNull();
    retried.flush(ok({ topics: [] }));
    expect(store.facets()).toEqual(jasmine.objectContaining({ topics: [] }));
    expect(store.facetsLoading()).toBeFalse();
  });
});
