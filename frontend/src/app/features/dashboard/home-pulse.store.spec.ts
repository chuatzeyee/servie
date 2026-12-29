import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { ModuleKey } from '../../core/models';
import { makeInsight } from '../tickets/brief/testing';
import { TICKETS_CLOCK } from '../tickets/state/tickets-store';
import { fromQueryParams } from '../tickets/state/view-state';
import { HomePulseStore, WEEK_LOAD_ERROR } from './home-pulse.store';

const today = new Date('2026-10-06T00:30:00Z'); // still 5 October in New York
const org = signal({ timezone: 'Asia/Manila' });
const sources = {
  datasets: [
    { dataset: 'interaction', first: '2025-01-01', last: '2026-10-05', rows: 10, gaps: [], missing_since: null, stale_days: 0, last_upload_at: null },
    { dataset: 'incident', first: '2025-01-01', last: '2026-10-05', rows: 10, gaps: [], missing_since: null, stale_days: 0, last_upload_at: null },
  ],
  batches: [],
};

describe('HomePulseStore', () => {
  let http: HttpTestingController;
  let store: HomePulseStore;

  function setup(hidden: ModuleKey[] = []): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        HomePulseStore,
        { provide: TICKETS_CLOCK, useValue: () => today },
        { provide: OrgProfileService, useValue: { profile: org } },
        { provide: AuthService, useValue: { can: (m: ModuleKey) => !hidden.includes(m) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(HomePulseStore);
    TestBed.flushEffects();
  }

  afterEach(() => http.verify());

  function flushSources(): void {
    http.expectOne('/api/tickets/sources').flush({ success: true, data: sources, error: null });
    TestBed.flushEffects();
  }

  it('asks for exactly the Brief default (latest complete week, compare prev, alerts hidden)', () => {
    setup();
    http.expectOne('/api/dashboard').flush({ success: true, data: null, error: null });
    http.expectOne('/api/huddles').flush({ success: true, data: [], error: null });
    expect(store.state()).toBe('loading');
    flushSources();
    const brief = fromQueryParams({}, today, '2026-10-05', 4);
    const req = http.expectOne((r) => r.url === '/api/tickets/insight');
    expect(req.request.params.get('date_from')).toBe(brief.from);
    expect(req.request.params.get('date_to')).toBe(brief.to);
    expect(req.request.params.get('compare')).toBe('prev');
    expect(req.request.params.get('noise')).toBe('hide');
    req.flush({ success: true, data: makeInsight(), error: null });
    expect(store.state()).toBe('ready');
    expect(store.counts().all).toBe(100);
  });

  it('keeps the All counts while another scope loads', () => {
    setup();
    http.expectOne('/api/dashboard').flush({ success: true, data: null, error: null });
    http.expectOne('/api/huddles').flush({ success: true, data: [], error: null });
    flushSources();
    http.expectOne((r) => r.url === '/api/tickets/insight').flush({ success: true, data: makeInsight(), error: null });
    store.setScope('incident');
    TestBed.flushEffects();
    expect(store.counts()).toEqual({ all: 100, interaction: 40, incident: 60 });
    const req = http.expectOne((r) => r.url === '/api/tickets/insight');
    expect(req.request.params.get('scope')).toBe('incident');
    req.flush({ success: true, data: makeInsight(), error: null });
  });

  it('reports an error state with the loader message', () => {
    setup();
    http.expectOne('/api/dashboard').flush({ success: true, data: null, error: null });
    http.expectOne('/api/huddles').flush({ success: true, data: [], error: null });
    flushSources();
    http.expectOne((r) => r.url === '/api/tickets/insight').flush({ detail: 'boom' }, { status: 500, statusText: 'Server Error' });
    expect(store.state()).toBe('error');
    expect(store.error()).toBeTruthy();
  });

  it('keeps the reason under the error heading only when the API gave one', () => {
    setup();
    http.expectOne('/api/dashboard').flush({ success: true, data: null, error: null });
    http.expectOne('/api/huddles').flush({ success: true, data: [], error: null });
    flushSources();
    // an unhandled 500 comes back as plain text: the loader falls back to the heading itself
    http.expectOne((r) => r.url === '/api/tickets/insight').flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    expect(store.state()).toBe('error');
    expect(store.error()).toBe(`${WEEK_LOAD_ERROR}.`);
    expect(store.errorDetail()).toBe('');
    store.retry();
    TestBed.flushEffects();
    http.expectOne((r) => r.url === '/api/tickets/insight').flush({ detail: 'The database is busy' }, { status: 503, statusText: 'Unavailable' });
    expect(store.errorDetail()).toBe('The database is busy');
    store.retry();
    TestBed.flushEffects();
    http.expectOne((r) => r.url === '/api/tickets/insight').error(new ProgressEvent('error'));
    expect(store.errorDetail()).toBe('Cannot reach the server. Check your connection.');
  });

  it('loads no ticket data without tickets: view', () => {
    setup(['tickets']);
    http.expectOne('/api/dashboard').flush({ success: true, data: null, error: null });
    http.expectOne('/api/huddles').flush({ success: true, data: [], error: null });
    http.expectNone('/api/tickets/sources');
    http.expectNone((r) => r.url === '/api/tickets/insight');
    expect(store.showTickets()).toBeFalse();
    expect(store.sourcesError()).toBeNull();
  });

  it('loads no huddles without huddles: view', () => {
    setup(['huddles']);
    http.expectOne('/api/dashboard').flush({ success: true, data: null, error: null });
    http.expectNone('/api/huddles');
    flushSources();
    http.expectOne((r) => r.url === '/api/tickets/insight').flush({ success: true, data: makeInsight(), error: null });
    expect(store.nextHuddle()).toBeNull();
  });

  it('skips the team request when neither tasks nor inventory is visible', () => {
    setup(['tasks', 'inventory']);
    http.expectNone('/api/dashboard');
    http.expectOne('/api/huddles').flush({ success: true, data: [], error: null });
    flushSources();
    http.expectOne((r) => r.url === '/api/tickets/insight').flush({ success: true, data: makeInsight(), error: null });
    expect(store.showTeam()).toBeTrue(); // the next huddle still has a home
  });
});
