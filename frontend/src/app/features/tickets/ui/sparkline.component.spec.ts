import { TestBed } from '@angular/core/testing';
import { SparklineComponent } from './sparkline.component';

describe('SparklineComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [SparklineComponent] }));

  function render(values: number[]): HTMLElement {
    const fixture = TestBed.createComponent(SparklineComponent);
    fixture.componentRef.setInput('values', values);
    fixture.componentRef.setInput('label', 'Tickets, last 8 weeks');
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('draws a 0-based line, hidden from assistive tech', () => {
    const el = render([0, 50, 100]);
    const svg = el.querySelector('svg') as SVGSVGElement;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('path.line')?.getAttribute('d')).toMatch(/^M/);
    expect(svg.querySelector('circle')).not.toBeNull();
  });

  it('speaks its values through a visually hidden data table of phrasing elements', () => {
    const el = render([1200, 50, 100]);
    const table = el.querySelector('.sr-only[role="table"]') as HTMLElement;
    expect(table.tagName).toBe('SPAN'); // valid inside the KPI tile's <button>
    expect(table.getAttribute('aria-label')).toBe('Tickets, last 8 weeks');
    expect(table.querySelectorAll('[role="row"]').length).toBe(4);
    const cells = Array.from(table.querySelectorAll('[role="row"]')[1].children).map((c) => c.textContent?.trim());
    expect(cells).toEqual(['1 of 3', '1,200']);
    expect(table.querySelectorAll('[role="row"]')[3].children[0].textContent?.trim()).toBe('3 of 3 (latest)');
    expect(el.querySelector('table')).toBeNull();
  });

  it('renders nothing without values and survives all zeros', () => {
    expect(render([]).querySelector('svg')).toBeNull();
    expect(render([0, 0, 0]).innerHTML).not.toContain('NaN');
  });
});
