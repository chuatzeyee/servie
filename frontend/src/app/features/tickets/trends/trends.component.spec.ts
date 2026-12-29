import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { makeInsight } from '../brief/testing';
import { TicketsApi } from '../data/tickets-api';
import { Insight, InsightQuery, Scope, Sources, TicketFilters } from '../models';
import { DateRange, PresetKey, rangeLabel } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { TrendsComponent } from './trends.component';
import { WITH_SERVICENOW } from '../../../core/ticket-system.testing';

const SOURCES: Sources = {
  batches: [],
  datasets: [
    { dataset: 'interaction', first: '2026-01-02', last: '2026-07-12', rows: 9, gaps: [], missing_since: null, stale_days: null, last_upload_at: null },
    { dataset: 'incident', first: '2024-01-01', last: '2026-07-13', rows: 9, gaps: [], missing_since: null, stale_days: null, last_upload_at: null },
  ],
};

class FakeStore {
  readonly overview = signal<Insight | null>(null);
  readonly overviewLoading = signal(false);
  readonly overviewError = signal<string | null>(null);
  readonly range = signal<DateRange>({ from: '2026-07-06', to: '2026-07-12' });
  readonly rangeLabel = signal(rangeLabel(this.range()));
  readonly preset = signal<PresetKey>('custom');
  readonly view = signal({ scope: '' as Scope, from: '2026-07-06', to: '2026-07-12', compare: 'prev', noise: 'hide' });
  readonly today = signal(new Date(2026, 9, 3));
  readonly fyMonth = signal(4);
  readonly dataThrough = signal<string | null>('2026-07-13');
  readonly sources = signal<Sources | null>(SOURCES);
  readonly sharedParams = signal({ scope: 'all' });
  readonly presets: PresetKey[] = [];
  readonly explored: TicketFilters[] = [];
  readonly ranges: DateRange[] = [];
  applyPreset(k: PresetKey): void {
    this.presets.push(k);
  }
  setRange(r: DateRange): void {
    this.ranges.push(r);
  }
  exploreWith(f: TicketFilters): void {
    this.explored.push(f);
  }
  retry(): void {}
}

describe('TrendsComponent', () => {
  let store: FakeStore;
  let queries: InsightQuery[];

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(TrendsComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    store = new FakeStore();
    queries = [];
    const api = {
      insight: (q: InsightQuery) => {
        queries.push(q);
        return of(makeInsight({ series: makeInsight().series.map((p) => ({ ...p, total: 3 })) }));
      },
    };
    TestBed.configureTestingModule({
      imports: [TrendsComponent],
      providers: [WITH_SERVICENOW, provideRouter([]), { provide: TicketsStore, useValue: store }, { provide: TicketsApi, useValue: api }],
    });
  });

  it('explains a short period and offers longer quick ranges', () => {
    store.overview.set(makeInsight());
    const el = render();
    expect(el.querySelector('.notice h2')?.textContent).toContain('too short');
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('.quick button'));
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Last 12 months', 'This FY (Apr to Mar)', 'Year to date', 'All time']);
    buttons[0].click();
    expect(store.presets).toEqual(['last-12m']);
  });

  it('shows no notice for a long period', () => {
    store.range.set({ from: '2025-08-01', to: '2026-07-31' });
    store.overview.set(makeInsight());
    expect(render().querySelector('.notice')).toBeNull();
  });

  it('opens Explore on the topic of a small multiple', () => {
    store.overview.set(makeInsight({ topic_series: [{ label: 'Printer Issue', points: [1, 2, 3, 4, 5, 6, 7] }] }));
    const el = render();
    el.querySelector<HTMLButtonElement>('app-trends-topic-multiples .tile')?.click();
    expect(store.explored).toEqual([{ topic: 'Printer Issue' }]);
  });

  it('loads the walk-up split over the resolved period only when the scope is All', () => {
    store.overview.set(makeInsight());
    const el = render();
    expect(queries).toEqual([
      { scope: 'interaction', date_from: '2026-07-06', date_to: '2026-07-12', compare: 'none', noise: 'show' },
    ]);
    expect(el.querySelector('#mix-channel')?.textContent).toContain('Channel');
  });

  it('hides the channel pane and the walk-up request for a single dataset', () => {
    store.view.update((v) => ({ ...v, scope: 'incident' as Scope }));
    store.overview.set(makeInsight());
    const el = render();
    expect(queries).toEqual([]);
    expect(el.querySelector('#mix-channel')).toBeNull();
  });

  it('shows the empty state for a period without tickets', () => {
    const ins = makeInsight();
    store.overview.set(makeInsight({ totals: { ...ins.totals, total: 0 } }));
    const el = render();
    expect(el.querySelector('tk-empty-state')).not.toBeNull();
    expect(el.querySelector('tk-line-chart')).toBeNull();
  });

  it('offers ranges that hold data when the default last 12 months is empty', () => {
    store.range.set({ from: '2025-10-01', to: '2026-09-30' });
    store.preset.set('last-12m');
    store.dataThrough.set('2024-03-10');
    const ins = makeInsight();
    store.overview.set(makeInsight({ totals: { ...ins.totals, total: 0 } }));
    const el = render();
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('tk-empty-state button'));
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Show the 12 months to 10 Mar 2024', 'Show all time']);
    buttons[0].click();
    buttons[1].click();
    expect(store.ranges).toEqual([{ from: '2023-04-01', to: '2024-03-10' }, { from: '', to: '' }]);
    expect(el.querySelector('tk-empty-state a')?.textContent).toContain('Data sources');
  });

  it('flags data that ends before the period, as the Brief does', () => {
    const ins = makeInsight();
    store.overview.set(makeInsight({ period: { ...ins.period, date_to: '2026-07-31', data_through: { interaction: '2026-07-12', incident: '2026-07-13' } } }));
    const flags = Array.from(render().querySelectorAll('.flag')).map((f) => f.textContent?.trim());
    expect(flags).toEqual(['Incident data ends 13 Jul', 'Walk-up data ends 12 Jul']);
  });

  it('withholds the volume change when the period runs past the data', () => {
    const ins = makeInsight();
    store.overview.set(makeInsight({ period: { ...ins.period, date_to: '2026-07-31', partial: true } }));
    const el = render();
    const head = el.querySelector('.headline');
    expect(head?.querySelector('tk-delta')).toBeNull();
    expect(head?.textContent).toContain('Not compared with the previous period');
    // the caveat reads under the chart, left-aligned, not squeezed into the headline
    expect(el.querySelector('.foot.caveat')?.textContent).toContain(
      'No walk-ups after 12 Jul 2026 or incidents after 13 Jul 2026, but the comparison is complete.',
    );
  });

  it('offers Retry when the analysis fails', () => {
    store.overviewError.set('Server down');
    const el = render();
    expect(el.querySelector('.error')?.textContent).toContain('Server down');
  });

  describe('volume headline, incomplete toggle and service quality', () => {
    beforeEach(() => localStorage.removeItem('tickets.trends.hideIncomplete'));
    afterEach(() => localStorage.removeItem('tickets.trends.hideIncomplete'));

    it('names the period and shows the comparison count in small type', () => {
      store.preset.set('ytd');
      store.overview.set(makeInsight());
      const el = render();
      expect(el.querySelector('.headline .unit')?.textContent).toContain('tickets this year to date');
      expect(el.querySelector('.headline .was')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('80 tickets, Week 27, 29 Jun to 5 Jul 2026');
    });

    it('hides the incomplete buckets at the ends of the period, and remembers it', () => {
      const base = makeInsight();
      store.overview.set(makeInsight({ series: base.series.map((p, i) => ({ ...p, partial: i === base.series.length - 1 })) }));
      const fixture = TestBed.createComponent(TrendsComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const toggle = el.querySelector<HTMLButtonElement>('button.switch')!;
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      toggle.click();
      fixture.detectChanges();
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect(localStorage.getItem('tickets.trends.hideIncomplete')).toBe('1');
      expect(el.textContent).toContain('Hidden as incomplete: Sun 12.');
    });

    it('shows the service quality rates with their change in points', () => {
      store.overview.set(makeInsight());
      const el = render();
      const panes = Array.from(el.querySelectorAll('app-trends-service .pane'));
      expect(panes.map((p) => p.querySelector('h3')?.textContent)).toEqual([
        'Walk-ups helped', 'Incidents resolved within 3 days', 'Customer satisfaction (CSAT)',
      ]);
      expect(panes[0].querySelector('.num')?.textContent).toBe('92%');
      expect(panes[0].querySelector('.pts')?.textContent).toBe('+6 pts');
    });
  });
});
