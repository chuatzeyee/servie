import { TestBed } from '@angular/core/testing';
import { DateRange } from '../state/period';
import { PeriodPickerComponent } from './period-picker.component';

describe('PeriodPickerComponent', () => {
  function open(range: DateRange, fyMonth: number): { labels: string[]; pressed: string[] } {
    const fixture = TestBed.createComponent(PeriodPickerComponent);
    fixture.componentRef.setInput('range', range);
    fixture.componentRef.setInput('today', new Date(2026, 9, 3));
    fixture.componentRef.setInput('fyMonth', fyMonth);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.current')!.click();
    fixture.detectChanges();
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.preset'));
    const text = (b: HTMLButtonElement): string => b.textContent!.trim();
    return { labels: buttons.map(text), pressed: buttons.filter((b) => b.getAttribute('aria-pressed') === 'true').map(text) };
  }

  it('offers the financial year by its months and marks the one shown', () => {
    const { labels, pressed } = open({ from: '2026-04-01', to: '2026-10-03' }, 4);
    expect(labels).toContain('Last FY (Apr to Mar)');
    expect(pressed).toEqual(['This FY (Apr to Mar)']);
  });

  it('leaves it out when the year starts in January, and shows an old link to it as a custom range', () => {
    const { labels, pressed } = open({ from: '2025-01-01', to: '2025-12-31' }, 1);
    expect(labels.some((l) => l.includes('FY'))).toBeFalse();
    expect(pressed).toEqual(['Custom range']);
  });
});
