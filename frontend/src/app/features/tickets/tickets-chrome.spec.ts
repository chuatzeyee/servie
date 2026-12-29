import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ExclusionsStore } from './state/exclusions-store';
import { TicketsStore } from './state/tickets-store';
import { FilterBarComponent } from './ui/filter-bar.component';

describe('the filter row of the Ticket Analyser', () => {
  const activeView = signal('trends');
  let f: ComponentFixture<FilterBarComponent>;

  beforeEach(() => {
    activeView.set('trends');
    const store = {
      range: signal({ from: '2026-12-21', to: '2026-12-27' }), today: signal(new Date(2026, 11, 29)), dataThrough: signal(null),
      fyMonth: signal(4), view: signal({ compare: 'prev', scope: '', noise: 'hide' }), activeView, noiseCount: signal(7),
      scopeCounts: signal({ all: 705, interaction: 390, incident: 315 }), patch: () => undefined, setRange: () => undefined,
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), { provide: TicketsStore, useValue: store },
        { provide: ExclusionsStore, useValue: { topics: signal([]), choices: signal([]), busy: signal(false), error: signal(''), canEdit: signal(true), loadList: () => undefined, loadTopics: () => undefined } },
      ],
    });
    f = TestBed.createComponent(FilterBarComponent);
  });

  function show(width: number, compact = false): HTMLElement {
    f.componentRef.setInput('width', width);
    f.componentRef.setInput('compact', compact);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('keeps the rarer switches in a group of their own, the last on the row', () => {
    const el = show(1440);
    const rare = el.querySelector('.bar > .rare')!;
    expect(rare).toBe(el.querySelector('.bar')!.lastElementChild!);
    expect(rare.querySelector('[role=switch]')).not.toBeNull();
    expect(rare.querySelector('tk-exclusions-button')).not.toBeNull();
    expect(el.querySelector('.more')).toBeNull();
  });

  it('drops the counts when its own row, not the window, is narrow', () => {
    expect(show(1200).querySelector('tk-segmented')!.textContent).toContain('705');
    expect(show(900).querySelector('tk-segmented')!.textContent).not.toContain('705');
  });

  it('moves the comparison and the switches into the sheet when it is compact', () => {
    const el = show(620, true);
    expect(el.querySelector('.more')).not.toBeNull();
    expect(el.querySelector('.rare')).toBeNull();
    expect(el.querySelector('.compare')).toBeNull();
    el.querySelector<HTMLElement>('.more')!.click();
    f.detectChanges();
    f.detectChanges(); // the sheet shows itself in an effect
    expect(document.querySelector('.tk-sheet-panel [role=switch]')).not.toBeNull();
  });

  it('has no switches on Reports, which count everything', () => {
    activeView.set('reports');
    expect(show(1440).querySelector('.rare')).toBeNull();
  });
});
