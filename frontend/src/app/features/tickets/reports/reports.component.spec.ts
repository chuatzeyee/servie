import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TicketsApi } from '../data/tickets-api';
import { Report, Sources } from '../models';
import { DateRange, rangeLabel } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { TEAMS_KEY } from './report-model';
import { ReportsComponent } from './reports.component';

const sources = (last: string): Sources => ({
  datasets: (['interaction', 'incident'] as const).map((dataset) => ({
    dataset, first: '2026-01-02', last, rows: 10, gaps: [], missing_since: null, stale_days: null, last_upload_at: null,
  })),
  batches: [],
});

class FakeStore {
  readonly range = signal<DateRange>({ from: '2026-07-06', to: '2026-07-12' });
  readonly rangeLabel = signal(rangeLabel(this.range()));
  readonly today = signal(new Date(2026, 9, 3));
  readonly sources = signal<Sources | null>(sources('2026-07-13'));
  readonly sourcesError = signal<string | null>(null);
  readonly sharedParams = signal({ scope: 'all', from: '2026-07-06', to: '2026-07-12' });
  readonly ranges: DateRange[] = [];
  setRange(r: DateRange): void {
    this.ranges.push(r);
  }
}

function makeReport(total: number, teams = [{ label: 'IT', count: total }]): Report {
  return {
    period: { date_from: '2026-07-06', date_to: '2026-07-12', label: 'Week 28, 6-12 Jul 2026', prev_from: '2026-06-29', prev_to: '2026-07-05' },
    total,
    prev_total: 158,
    delta_pct: total ? -7 : null,
    datasets: total
      ? [{ dataset: 'incident', label: 'Incidents', total, prev: 158, delta_pct: -7, topics: [], context: [], more_topics: 0, more_tickets: 0 }]
      : [],
    teams,
    email: { subject: 'Management Weekly Update, 06 to 12 Jul 2026', body: total ? 'Director,\n\nVolumes.' : '' },
  };
}

const week27 = (total: number): Report => ({
  ...makeReport(total),
  period: { date_from: '2026-06-29', date_to: '2026-07-05', label: 'Week 27 · 29 Jun–5 Jul 2026', prev_from: '2026-06-22', prev_to: '2026-06-28' },
});

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const reportUrl = (r: { url: string }): boolean => r.url === '/api/tickets/report';
const pngUrl = (r: { url: string }): boolean => r.url === '/api/tickets/mobile-summary';

describe('ReportsComponent', () => {
  let store: FakeStore;
  let http: HttpTestingController;

  beforeEach(() => {
    // reduced motion: numbers land at once instead of counting up
    const real = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake((q: string) =>
      q.includes('prefers-reduced-motion')
        ? ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
        : real(q),
    );
    localStorage.removeItem(TEAMS_KEY);
    store = new FakeStore();
    TestBed.configureTestingModule({
      imports: [ReportsComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: TicketsStore, useValue: store },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => localStorage.removeItem(TEAMS_KEY));

  function render(): { fixture: ComponentFixture<ReportsComponent>; el: HTMLElement; refresh: () => void } {
    const fixture = TestBed.createComponent(ReportsComponent);
    const refresh = (): void => {
      fixture.detectChanges();
      TestBed.flushEffects();
      fixture.detectChanges();
    };
    refresh();
    return { fixture, el: fixture.nativeElement as HTMLElement, refresh };
  }

  function answer(req: TestRequest, body: unknown): void {
    req.flush({ success: true, data: body, error: null });
  }

  it('loads the period for all teams, then the PNG, and shows the digest and email', () => {
    const { el, refresh } = render();
    const req = http.expectOne(reportUrl);
    expect(req.request.params.get('date_from')).toBe('2026-07-06');
    expect(req.request.params.get('date_to')).toBe('2026-07-12');
    expect(req.request.params.has('teams')).toBeFalse();
    http.expectNone(pngUrl);
    answer(req, makeReport(147));
    refresh();

    const png = http.expectOne(pngUrl);
    expect(png.request.responseType).toBe('blob');
    png.flush(new Blob(['png'], { type: 'image/png' }));
    refresh();

    const digest = text(el.querySelector('app-report-digest'));
    expect(digest).toContain('Tickets 147');
    expect(digest).toMatch(/7(\.0)?% \(-11\)/);
    expect((el.querySelector('#report-body') as HTMLTextAreaElement).value).toBe('Director,\n\nVolumes.');
    expect(el.querySelector('app-report-png img')).not.toBeNull();
  });

  it('waits for the data sources before asking for a report, since they set the default period', () => {
    store.sources.set(null);
    const { refresh } = render();
    http.expectNone(reportUrl);
    store.sourcesError.set('Could not load data sources.');
    refresh();
    http.expectOne(reportUrl);
  });

  it('reads a broken stored selection as all teams', () => {
    localStorage.setItem(TEAMS_KEY, '{oops');
    render();
    const req = http.expectOne(reportUrl);
    expect(req.request.params.has('teams')).toBeFalse();
  });

  it('filters by the stored teams, keeps the team list from the unfiltered report and persists changes', () => {
    localStorage.setItem(TEAMS_KEY, '["Apps"]');
    const { el, refresh } = render();
    const [base, filtered] = http.match(reportUrl);
    expect(base.request.params.has('teams')).toBeFalse();
    expect(filtered.request.params.get('teams')).toBe('Apps');
    answer(base, makeReport(147, [{ label: 'IT', count: 120 }, { label: 'Apps', count: 27 }]));
    answer(filtered, makeReport(27, [{ label: 'Apps', count: 27 }]));
    refresh();
    http.match(pngUrl).forEach((r) => r.flush(new Blob(['png'], { type: 'image/png' })));

    const chips = Array.from(el.querySelectorAll<HTMLButtonElement>('app-report-setup .chip'));
    expect(chips.map((c) => [text(c), c.getAttribute('aria-pressed')])).toEqual([
      ['All teams 147', 'false'],
      ['IT 120', 'false'],
      ['Apps 27', 'true'],
    ]);
    chips[1].click();
    refresh();
    expect(JSON.parse(localStorage.getItem(TEAMS_KEY) ?? '')).toEqual(['Apps', 'IT']);
    expect(http.expectOne(reportUrl).request.params.get('teams')).toBe('Apps,IT');

    chips[0].click();
    refresh();
    expect(JSON.parse(localStorage.getItem(TEAMS_KEY) ?? '')).toEqual([]);
  });

  it('explains an empty period and offers the latest week with data', () => {
    store.range.set({ from: '2026-09-21', to: '2026-09-27' });
    store.rangeLabel.set(rangeLabel(store.range()));
    const { el, refresh } = render();
    answer(http.expectOne(reportUrl), makeReport(0, []));
    refresh();
    http.expectNone(pngUrl);

    const empty = el.querySelector('tk-empty-state');
    expect(text(empty)).toContain('No tickets in Week 39');
    expect(text(empty)).toContain('Latest data ends 13 Jul 2026');
    (Array.from(empty?.querySelectorAll('button') ?? []).find((b) => text(b).startsWith('Jump')) as HTMLButtonElement).click();
    expect(store.ranges).toEqual([{ from: '2026-07-06', to: '2026-07-12' }]);
    expect(text(el.querySelector('.coverage'))).toContain('No walk-up data after 13 Jul. Upload the latest export');
  });

  it('offers all teams when only the team filter empties the report', () => {
    localStorage.setItem(TEAMS_KEY, '["Gone"]');
    const { el, refresh } = render();
    const [base, filtered] = http.match(reportUrl);
    answer(base, makeReport(147));
    answer(filtered, makeReport(0, []));
    refresh();
    const empty = el.querySelector('tk-empty-state');
    expect(text(empty)).toContain('No tickets for the selected teams');
    (empty?.querySelector('button') as HTMLButtonElement).click();
    refresh();
    expect(JSON.parse(localStorage.getItem(TEAMS_KEY) ?? '')).toEqual([]);
  });

  function goTo(range: DateRange, refresh: () => void): void {
    store.range.set(range);
    store.rangeLabel.set(rangeLabel(range));
    refresh();
  }

  it('shows loading, not a false empty state, while moving from an empty period to one with data', () => {
    store.range.set({ from: '2026-09-21', to: '2026-09-27' });
    store.rangeLabel.set(rangeLabel(store.range()));
    const { el, refresh } = render();
    answer(http.expectOne(reportUrl), makeReport(0, []));
    refresh();
    expect(text(el)).toContain('No tickets in Week 39');

    goTo({ from: '2026-07-06', to: '2026-07-12' }, refresh);
    const pending = http.expectOne(reportUrl);
    expect(text(el)).not.toContain('No tickets in');
    expect(el.querySelector('tk-empty-state')).toBeNull();
    expect(el.querySelector('.sk-wrap .skeleton')).not.toBeNull();

    answer(pending, makeReport(147));
    refresh();
    expect(text(el.querySelector('app-report-digest'))).toContain('Tickets 147');
  });

  it("never saves the previous period's PNG under the new period's filename", () => {
    const saved: string[] = [];
    spyOn(TestBed.inject(TicketsApi), 'saveBlob').and.callFake((_blob: Blob, name: string) => {
      saved.push(name);
    });
    const { el, refresh } = render();
    answer(http.expectOne(reportUrl), makeReport(147));
    refresh();
    http.expectOne(pngUrl).flush(new Blob(['week 28'], { type: 'image/png' }));
    refresh();

    goTo({ from: '2026-06-29', to: '2026-07-05' }, refresh);
    answer(http.expectOne(reportUrl), week27(158));
    refresh();
    const pending = http.expectOne(pngUrl);
    const actions = (): HTMLButtonElement[] => Array.from(el.querySelectorAll<HTMLButtonElement>('app-report-png .actions button'));
    expect(actions().map((b) => b.disabled)).toEqual([true, true]);
    actions()[0].click();
    expect(saved).toEqual([]);

    pending.flush(new Blob(['week 27'], { type: 'image/png' }));
    refresh();
    expect(actions().map((b) => b.disabled)).toEqual([false, false]);
    actions()[0].click();
    expect(saved).toEqual(['it_ticket_summary_2026-06-29_2026-07-05.png']);
  });

  it('reports a failed team list inline with Retry instead of showing zero counts', () => {
    localStorage.setItem(TEAMS_KEY, '["Apps"]');
    const { el, refresh } = render();
    const [base, filtered] = http.match(reportUrl);
    base.flush({ detail: 'Boom' }, { status: 500, statusText: 'Server Error' });
    answer(filtered, makeReport(27, [{ label: 'Apps', count: 27 }]));
    refresh();
    http.match(pngUrl).forEach((r) => r.flush(new Blob(['png'], { type: 'image/png' })));

    const setup = el.querySelector('app-report-setup');
    const alert = setup?.querySelector('[role="alert"]') ?? null;
    expect(text(alert)).toContain('Could not load the team list');
    const chips = Array.from(setup?.querySelectorAll<HTMLButtonElement>('.chip') ?? []);
    expect(chips.map((c) => [text(c), c.getAttribute('aria-pressed')])).toEqual([
      ['All teams', 'false'],
      ['Apps', 'true'],
    ]);
    expect(el.querySelector('app-report-digest')).not.toBeNull();

    (alert?.querySelector('button') as HTMLButtonElement).click();
    refresh();
    expect(http.expectOne(reportUrl).request.params.has('teams')).toBeFalse();
  });

  it('blames the team filter, not the period, when the all-teams total is unknown', () => {
    localStorage.setItem(TEAMS_KEY, '["Apps"]');
    const { el, refresh } = render();
    const [base, filtered] = http.match(reportUrl);
    base.flush({ detail: 'Boom' }, { status: 500, statusText: 'Server Error' });
    answer(filtered, makeReport(0, []));
    refresh();
    const empty = el.querySelector('tk-empty-state');
    expect(text(empty)).toContain('No tickets for the selected teams');
    expect(text(empty)).not.toContain('No tickets in');
    expect(text(empty)).not.toContain('all teams had');
    expect(text(empty?.querySelector('button') ?? null)).toBe('Include all teams');
  });

  it('shows a retryable error', () => {
    const { el, refresh } = render();
    http.expectOne(reportUrl).flush({ detail: 'Boom' }, { status: 500, statusText: 'Server Error' });
    refresh();
    const alert = el.querySelector('section.main app-load-error [role="alert"]');
    expect(text(alert)).toContain('Boom');
    (alert?.querySelector('button') as HTMLButtonElement).click();
    refresh();
    http.expectOne(reportUrl);
  });
});
