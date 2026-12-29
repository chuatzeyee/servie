import { TestBed } from '@angular/core/testing';
import { Heatmap } from '../models';
import { HeatmapComponent } from './heatmap.component';

function heatmap(entries: [number, number, number][]): Heatmap {
  const cells = Array.from({ length: 7 }, (_, d) =>
    Array.from({ length: 24 }, (_, h) => entries.find(([ed, eh]) => ed === d && eh === h)?.[2] ?? 0),
  );
  return { cells, max: Math.max(0, ...entries.map((e) => e[2])) };
}

describe('HeatmapComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [HeatmapComponent] }));

  function render(data: Heatmap) {
    const fixture = TestBed.createComponent(HeatmapComponent);
    fixture.componentRef.setInput('heatmap', data);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('identifies the busiest cell and captions it', () => {
    const { fixture, el } = render(heatmap([[0, 9, 300], [2, 14, 120], [4, 22, 5]]));
    expect(fixture.componentInstance.busiest()).toBe('Mon 09:00-10:00, 300 tickets');
    expect(el.querySelector('.caption')?.textContent).toContain('Mon 09:00-10:00, 300 tickets');
    const busiest = el.querySelector('.cell.busiest');
    expect(busiest?.getAttribute('aria-label')).toBe('Mon 09:00-10:00: 300 tickets');
  });

  it('shows 07:00-19:00 and folds other hours into one column', () => {
    const { el } = render(heatmap([[4, 22, 5], [4, 3, 2], [4, 10, 1]]));
    expect(el.querySelectorAll('.cell[data-day="0"]').length).toBe(12);
    const other = el.querySelector('.other[data-day="4"]');
    expect(other?.textContent?.trim()).toBe('7');
    expect(other?.getAttribute('aria-label')).toBe('Fri outside 07:00-19:00: 7 tickets');
  });

  it('uses a five-step ramp', () => {
    const { el } = render(heatmap([[0, 7, 100], [0, 8, 50], [0, 9, 1]]));
    const steps = Array.from(el.querySelectorAll('.cell[data-day="0"]')).map((c) => c.getAttribute('data-step'));
    expect(steps.slice(0, 4)).toEqual(['5', '3', '1', '0']);
    expect(el.querySelectorAll('.ramp .swatch').length).toBe(5);
  });

  it('includes a visually hidden data table and handles an empty heatmap', () => {
    const { fixture, el } = render(heatmap([]));
    expect(fixture.componentInstance.busiest()).toBe('');
    expect(el.querySelector('.sr-only table')?.querySelectorAll('tbody tr').length).toBe(7);
    expect(el.innerHTML).not.toContain('NaN');
  });

  it('roves keyboard focus across cells with one tab stop', () => {
    const { fixture, el } = render(heatmap([[0, 9, 300]]));
    const stops = el.querySelectorAll('.cell[tabindex="0"]');
    expect(stops.length).toBe(1);
    expect(stops[0].classList).toContain('busiest');
    expect(el.querySelectorAll('.cell[tabindex="-1"]').length).toBe(7 * 12 - 1);
    const start = stops[0] as HTMLElement;
    start.focus();
    start.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Mon 10:00-11:00: 0 tickets');
    expect(el.querySelectorAll('.cell[tabindex="0"]').length).toBe(1);
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Tue 10:00-11:00: 0 tickets');
  });

  it('shows one shared tooltip on focus and on hover', () => {
    const { fixture, el } = render(heatmap([[0, 9, 300], [2, 14, 120]]));
    expect(el.querySelector('.tip')).toBeNull();
    const busiest = el.querySelector('.cell.busiest') as HTMLElement;
    busiest.focus();
    fixture.detectChanges();
    expect(el.querySelectorAll('.tip').length).toBe(1);
    expect(el.querySelector('.tip strong')?.textContent?.trim()).toBe('300');
    expect(el.querySelector('.tip')?.textContent).toContain('Mon 09:00-10:00');
    expect(busiest.classList).toContain('on');
    busiest.blur();
    fixture.detectChanges();
    expect(el.querySelector('.tip')).toBeNull();
    const wed = el.querySelector('.cell[data-day="2"][data-hour="14"]') as HTMLElement;
    wed.dispatchEvent(new PointerEvent('pointerenter'));
    fixture.detectChanges();
    expect(el.querySelector('.tip')?.textContent).toContain('120');
    expect(el.querySelector('.tip')?.textContent).toContain('Wed 14:00-15:00');
    (el.querySelector('.grid') as HTMLElement).dispatchEvent(new PointerEvent('pointerleave'));
    fixture.detectChanges();
    expect(el.querySelector('.tip')).toBeNull();
  });
});
