import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { makeInsight, rank } from '../brief/testing';
import { Insight, TicketFilters } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { BreakdownsComponent, breakdownLimits, breakdownPanels } from './breakdowns.component';

class FakeStore {
  readonly explore = signal<Insight | null>(null);
  readonly exploreLoading = signal(false);
  readonly exploreError = signal<string | null>(null);
  readonly view = signal<{ filters: TicketFilters }>({ filters: {} });
  readonly set: [keyof TicketFilters, string][] = [];
  setFilter(k: keyof TicketFilters, v: string): void {
    this.set.push([k, v]);
  }
  retry(): void {}
}

const titles = (i: Insight | null) => breakdownPanels(i).map((p) => p.title);

describe('breakdownPanels', () => {
  it('gives Departments, Teams and Priorities their own panels, in spec order', () => {
    const i = makeInsight({ priorities: [rank('3 - Moderate', 5)] });
    expect(titles(i)).toEqual(['Topics', 'Applications', 'Departments', 'Teams', 'Priorities']);
    expect(breakdownPanels(i).map((p) => p.side)).toEqual([false, false, true, true, true]);
  });

  it('drops Teams with a single team and side dimensions with nothing to rank', () => {
    const i = makeInsight({ teams: [rank('IT', 100)], departments: [rank('EN', 4)], priorities: [] });
    expect(titles(i)).toEqual(['Topics', 'Applications', 'Departments']);
  });

  it('keeps Topics and Applications even when empty, and shows nothing for an empty slice', () => {
    expect(titles(makeInsight({ applications: [], teams: [], departments: [] }))).toEqual(['Topics', 'Applications']);
    const empty = makeInsight();
    expect(breakdownPanels({ ...empty, totals: { ...empty.totals, total: 0 } })).toEqual([]);
    expect(breakdownPanels(null)).toEqual([]);
  });

  it('leaves out a dimension that is already filtered', () => {
    const i = makeInsight({ priorities: [rank('3 - Moderate', 5)] });
    expect(breakdownPanels(i, { application: 'Zoom', team: 'IT' }).map((p) => p.title)).toEqual([
      'Topics',
      'Departments',
      'Priorities',
    ]);
  });

  it('totals each panel from its own ranking', () => {
    const p = breakdownPanels(makeInsight({ departments: [rank('EN', 4), rank('HR', 6)] }))[2];
    expect(p.total).toBe(10);
  });
});

describe('breakdownLimits', () => {
  it('shows five bars everywhere except when short panels stack beside the long ones', () => {
    expect(breakdownLimits('wide', 3)).toEqual({ main: 5, side: 5 });
    expect(breakdownLimits('narrow', 2)).toEqual({ main: 5, side: 5 });
    expect(breakdownLimits('mid', 1)).toEqual({ main: 5, side: 5 });
    expect(breakdownLimits('mid', 2)).toEqual({ main: 8, side: 3 });
    expect(breakdownLimits('mid', 3)).toEqual({ main: 10, side: 2 });
  });
});

describe('BreakdownsComponent', () => {
  let store: FakeStore;

  beforeEach(() => {
    store = new FakeStore();
    TestBed.configureTestingModule({
      imports: [BreakdownsComponent],
      providers: [{ provide: TicketsStore, useValue: store }],
    });
  });

  it('renders one panel per dimension and filters by the clicked bar', () => {
    store.explore.set(makeInsight({ priorities: [rank('2 - High', 3)] }));
    const fixture = TestBed.createComponent(BreakdownsComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const sections = Array.from(el.querySelectorAll('section'));
    expect(sections.map((s) => s.getAttribute('aria-label'))).toEqual([
      'Topics breakdown',
      'Applications breakdown',
      'Departments breakdown',
      'Teams breakdown',
      'Priorities breakdown',
    ]);
    expect(el.querySelector('tk-segmented')).toBeNull();
    (sections[2].querySelector('button.row') as HTMLButtonElement).click();
    (sections[4].querySelector('button.row') as HTMLButtonElement).click();
    expect(store.set).toEqual([
      ['department', 'Finance'],
      ['priority', '2 - High'],
    ]);
  });
});
