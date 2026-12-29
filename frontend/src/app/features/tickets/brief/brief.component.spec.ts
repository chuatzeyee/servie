import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { TicketsApi } from '../data/tickets-api';
import { Insight, Scope, Sources, TicketFilters } from '../models';
import { DateRange, rangeLabel } from '../state/period';
import { ExclusionsStore } from '../state/exclusions-store';
import { TicketsStore } from '../state/tickets-store';
import { ColumnChartComponent } from '../ui/column-chart.component';
import { DeckNarrative } from '../present/deck-narrative';
import { AiSummaryComponent } from './ai-summary.component';
import { BriefComponent } from './brief.component';
import { makeInsight, rank } from './testing';

class FakeStore {
  readonly overview = signal<Insight | null>(null);
  readonly overviewLoading = signal(false);
  readonly overviewError = signal<string | null>(null);
  readonly range = signal<DateRange>({ from: '2026-07-06', to: '2026-07-12' });
  readonly rangeLabel = signal('');
  readonly view = signal({ scope: '' as Scope, from: '2026-07-06', to: '2026-07-12', compare: 'prev', noise: 'hide' });
  readonly today = signal(new Date(2026, 9, 3));
  readonly dataThrough = signal<string | null>('2026-07-13');
  readonly sources = signal<Sources | null>(null);
  readonly sharedParams = signal({ scope: 'all', from: '2026-07-06', to: '2026-07-12' });
  readonly ranges: DateRange[] = [];
  readonly explored: TicketFilters[] = [];
  retries = 0;

  constructor() {
    this.rangeLabel.set(rangeLabel(this.range()));
  }
  setRange(r: DateRange): void {
    this.ranges.push(r);
    this.range.set(r);
    this.rangeLabel.set(rangeLabel(r));
    this.view.update((v) => ({ ...v, from: r.from, to: r.to }));
  }
  exploreWith(f: TicketFilters): void {
    this.explored.push(f);
  }
  retry(): void {
    this.retries++;
  }
}

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('BriefComponent', () => {
  let store: FakeStore;

  beforeEach(() => {
    store = new FakeStore();
    TestBed.configureTestingModule({
      imports: [BriefComponent],
      providers: [provideRouter([]), { provide: TicketsStore, useValue: store }, { provide: TicketsApi, useValue: {} },
        { provide: ExclusionsStore, useValue: { topics: signal<string[]>([]), loadList: () => undefined } }],
    });
  });

  function render() {
    const fixture = TestBed.createComponent(BriefComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const refresh = () => fixture.detectChanges();
    return { fixture, el, refresh };
  }

  it('shows skeletons while the first load is in flight', () => {
    store.overviewLoading.set(true);
    const { el } = render();
    expect(el.querySelector('app-brief-skeleton')).not.toBeNull();
    expect(el.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(el.querySelector('tk-kpi-tile')).toBeNull();
  });

  it('shows an error card whose Retry re-runs the load', () => {
    store.overviewError.set('Could not load the ticket analysis.');
    const { el } = render();
    const card = el.querySelector('[role="alert"]');
    expect(text(card)).toContain('Could not load the ticket analysis.');
    (card?.querySelector('button') as HTMLButtonElement).click();
    expect(store.retries).toBe(1);
  });

  it('renders KPI tiles, the alerts and facilities note, findings, volume, rankings, heatmap, resolution and AI card', () => {
    store.overview.set(makeInsight());
    const { el } = render();
    expect(el.querySelectorAll('tk-kpi-tile').length).toBe(6);
    expect(text(el.querySelector('.lede'))).toContain('100 tickets, including 4 unclassified and 8 alerts and facilities');
    expect(el.querySelector('app-brief-findings')).not.toBeNull();
    expect(el.querySelector('tk-column-chart')).not.toBeNull();
    expect(el.querySelectorAll('tk-bar-list').length).toBe(3); // topics, applications, teams (2 teams)
    expect(el.querySelector('tk-heatmap')).not.toBeNull();
    expect(el.querySelector('app-brief-resolution')).not.toBeNull();
    expect(el.querySelector('app-brief-ai-summary')).not.toBeNull();
  });

  it('does not flag a current export for a period that ends today, but flags a stale one', () => {
    const base = makeInsight();
    const period = { ...base.period, date_from: '2026-09-28', date_to: '2026-10-03' };
    store.overview.set(makeInsight({ period: { ...period, data_through: { interaction: '2026-10-02', incident: '2026-10-02' } } }));
    const { el, refresh } = render();
    expect(el.querySelectorAll('.flag').length).toBe(0);
    store.overview.set(makeInsight({ period: { ...period, data_through: { interaction: '2026-10-02', incident: '2026-09-30' } } }));
    refresh();
    expect(Array.from(el.querySelectorAll('.flag')).map(text)).toEqual(['Incident data ends 30 Sep']);
  });

  it('flags a dataset that is missing from the comparison window', () => {
    const ds = (dataset: 'interaction' | 'incident', first: string) =>
      ({ dataset, first, last: null, rows: 1, gaps: [], missing_since: null, stale_days: null, last_upload_at: null });
    store.sources.set({ batches: [], datasets: [ds('interaction', '2026-07-01'), ds('incident', '2024-01-01')] });
    store.overview.set(makeInsight());
    const { el } = render();
    expect(Array.from(el.querySelectorAll('.flag')).map(text)).toContain('No walk-up data before 1 Jul 2026 to compare');
  });

  it('hands a generated AI summary to the deck for the same period', () => {
    store.overview.set(makeInsight());
    const { fixture } = render();
    const ai = fixture.debugElement.query(By.directive(AiSummaryComponent)).componentInstance as AiSummaryComponent;
    const query = ai.query();
    ai.generated.emit({
      query,
      analysis: { analysis: '## Actions\n- Restock toner on level 3', provider: 'local', generated_at: '2026-10-03T08:00:00Z' },
    });
    expect(TestBed.inject(DeckNarrative).actionsFor(query)).toEqual(['Restock toner on level 3']);
  });

  it('opens Explore from a finding and from a ranked bar', () => {
    store.overview.set(makeInsight());
    const { el } = render();
    const findings = el.querySelectorAll<HTMLButtonElement>('app-brief-findings button');
    findings[0].click(); // the volume finding opens the whole period
    findings[1].click();
    (el.querySelector('tk-bar-list button.row') as HTMLButtonElement).click();
    expect(store.explored).toEqual([{}, { topic: 'Printer Issue' }, { topic: 'Printer Issue' }]);
  });

  it('switches the topic ranking to families', () => {
    store.overview.set(makeInsight());
    const { el, refresh } = render();
    const families = Array.from(el.querySelectorAll('tk-segmented button')).find((b) => text(b) === 'Families');
    (families as HTMLButtonElement).click();
    refresh();
    (el.querySelector('tk-bar-list button.row') as HTMLButtonElement).click();
    expect(store.explored).toEqual([{ family: 'Hardware & Devices' }]);
  });

  it('shows Teams only when there is more than one and Departments only for incidents', () => {
    const base = makeInsight();
    store.overview.set(makeInsight({ teams: [rank('Front Desk', 40)] }));
    const { el, refresh } = render();
    expect(el.querySelectorAll('tk-bar-list').length).toBe(2);
    store.view.update((v) => ({ ...v, scope: 'incident' }));
    store.overview.set(base);
    refresh();
    expect(el.querySelectorAll('tk-bar-list').length).toBe(4);
  });

  it('narrows the period to a clicked bucket and offers the way back', () => {
    store.overview.set(makeInsight());
    const { fixture, el, refresh } = render();
    const chart = fixture.debugElement.query(By.directive(ColumnChartComponent)).componentInstance as ColumnChartComponent;
    chart.pick.emit(makeInsight().series[2]);
    refresh();
    expect(store.ranges).toEqual([{ from: '2026-07-08', to: '2026-07-08' }]);
    const back = el.querySelector('button.back') as HTMLButtonElement;
    expect(text(back)).toBe('Back to Week 28, 6-12 Jul 2026');
    back.click();
    refresh();
    expect(store.ranges.at(-1)).toEqual({ from: '2026-07-06', to: '2026-07-12' });
    expect(el.querySelector('button.back')).toBeNull();
  });

  it('explains an empty period and jumps to the latest week with data', () => {
    const base = makeInsight();
    store.range.set({ from: '2026-09-21', to: '2026-09-27' });
    store.overview.set(makeInsight({
      period: { ...base.period, date_from: '2026-09-21', date_to: '2026-09-27', partial: true,
        data_through: { interaction: '2026-07-12', incident: '2026-07-13' } },
      totals: { ...base.totals, total: 0, issues: 0, enquiries: 0, by_dataset: { interaction: 0, incident: 0 } },
    }));
    const { el } = render();
    const empty = el.querySelector('tk-empty-state');
    expect(text(empty)).toContain('No tickets between 21 and 27 Sep');
    expect(text(empty)).toContain('Latest incident data ends 13 Jul 2026; walk-up data ends 12 Jul 2026.');
    expect(el.querySelector('tk-kpi-tile')).toBeNull();
    const sources = empty?.querySelector('a') as HTMLAnchorElement;
    expect(text(sources)).toBe('Data sources');
    expect(sources.getAttribute('href')).toContain('section=sources');
    const jump = Array.from(empty?.querySelectorAll('button') ?? []).find((b) => text(b) === 'Jump to latest week with data');
    (jump as HTMLButtonElement).click();
    expect(store.ranges).toEqual([{ from: '2026-07-06', to: '2026-07-12' }]);
  });
});
