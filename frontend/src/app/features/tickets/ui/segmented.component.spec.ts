import { TestBed } from '@angular/core/testing';
import { SegmentedComponent } from './segmented.component';

describe('SegmentedComponent', () => {
  it('marks the current option pressed and emits on change', () => {
    TestBed.configureTestingModule({ imports: [SegmentedComponent] });
    const fixture = TestBed.createComponent(SegmentedComponent);
    const changes: string[] = [];
    fixture.componentInstance.change.subscribe((v) => changes.push(v));
    fixture.componentRef.setInput('label', 'Scope');
    fixture.componentRef.setInput('value', 'all');
    fixture.componentRef.setInput('options', [
      { value: 'all', label: 'All', count: 1234 },
      { value: 'walkup', label: 'Walk-ups', count: 0 },
      { value: 'incident', label: 'Incidents', count: null },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Scope');
    const buttons = Array.from(el.querySelectorAll('button'));
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    expect(buttons[0].textContent).toContain('1,234');
    expect(buttons[1].querySelector('.count')?.textContent?.trim()).toBe('0');
    expect(buttons[2].querySelector('.count')).toBeNull();
    buttons[0].click();
    buttons[1].click();
    expect(changes).toEqual(['walkup']);
  });
});
