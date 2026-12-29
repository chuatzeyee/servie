import { TestBed } from '@angular/core/testing';
import { Resolution } from '../models';
import { ResolutionPanelComponent } from './resolution-panel.component';
import { makeInsight } from './testing';

function create(resolution: Resolution) {
  const fixture = TestBed.createComponent(ResolutionPanelComponent);
  fixture.componentRef.setInput('resolution', resolution);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
/** Visible texts of the element's children, space-joined (templates drop whitespace between elements). */
const parts = (el: Element): string => Array.from(el.children).map(text).filter(Boolean).join(' ');

describe('ResolutionPanelComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [ResolutionPanelComponent] }));
  const resolution = makeInsight().resolution!;

  it('shows the median and 90th percentile in hours with the resolved count', () => {
    const el = create(resolution);
    const stats = Array.from(el.querySelectorAll('.stat')).map(parts);
    expect(stats).toEqual(['Median 26.5 h', '90th percentile 98.2 h']);
    expect(text(el.querySelector('.basis'))).toBe('Across 50 resolved tickets');
  });

  it('shows the share resolved within 1, 3 and 5 days as meters', () => {
    const el = create(resolution);
    const meters = Array.from(el.querySelectorAll('.within li'));
    expect(meters.map(parts)).toEqual(['1 day 42%', '3 days 80%', '5 days 91.5%']);
    expect((meters[2].querySelector('.fill') as HTMLElement).style.width).toBe('91.5%');
  });

  it('draws median-by-priority bars on one scale', () => {
    const el = create(resolution);
    const rows = Array.from(el.querySelectorAll('.priority li:not(.cols)'));
    expect(rows.map((r) => text(r.querySelector('.name')))).toEqual(['2 - High', '4 - Low']);
    expect(rows.map((r) => text(r.querySelector('.value')))).toEqual(['6 h', '30 h']);
    expect((rows[0].querySelector('.fill') as HTMLElement).style.width).toBe('20%');
    // hidden inside a clipping wrapper: a table cannot shrink to 1px and would widen the page
    expect(el.querySelector('.sr-only > table')).not.toBeNull();
  });

  it('leaves out the priority section when no ticket has a priority', () => {
    const el = create({ ...resolution, by_priority: [] });
    expect(el.querySelector('.priority')).toBeNull();
  });
});
