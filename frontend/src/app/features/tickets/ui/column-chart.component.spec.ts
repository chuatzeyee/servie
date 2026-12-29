import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SeriesPoint } from '../models';
import { ColumnChartComponent } from './column-chart.component';

function point(over: Partial<SeriesPoint>): SeriesPoint {
  return {
    key: '2026-07-06', label: '6 Jul', total: 0, issues: 0, enquiries: 0,
    prev: null, partial: false, gap: false, median_resolution_hours: null, ...over,
  };
}

const POINTS: SeriesPoint[] = [
  point({ key: '2026-07-06', label: '6 Jul', total: 21, issues: 18, enquiries: 3, prev: 17 }),
  point({ key: '2026-07-13', label: '13 Jul', total: 275, issues: 200, enquiries: 75, prev: 300 }),
  point({ key: '2026-07-20', label: '20 Jul', total: 550, issues: 550, enquiries: 0, prev: 500 }),
  point({ key: '2026-07-27', label: '27 Jul', total: 40, issues: 30, enquiries: 10, prev: 20, partial: true }),
];

describe('ColumnChartComponent', () => {
  let fixture: ComponentFixture<ColumnChartComponent>;
  let el: HTMLElement;

  function render(points: SeriesPoint[], extra: Record<string, unknown> = {}): void {
    fixture = TestBed.createComponent(ColumnChartComponent);
    fixture.componentRef.setInput('label', 'Tickets per week');
    fixture.componentRef.setInput('points', points);
    Object.entries(extra).forEach(([k, v]) => fixture.componentRef.setInput(k, v));
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => TestBed.configureTestingModule({ imports: [ColumnChartComponent] }));

  it('renders one column per point with a descriptive label and a single tab stop', () => {
    render(POINTS, { showPrev: false });
    const cols = Array.from(el.querySelectorAll('g[role="button"]'));
    expect(cols.length).toBe(4);
    expect(cols.filter((c) => c.getAttribute('tabindex') === '0').length).toBe(1);
    expect(cols[3].getAttribute('tabindex')).toBe('0');
    expect(cols[0].getAttribute('aria-label')).toBe('6 Jul: 21 tickets, 18 issues, 3 enquiries');
    expect(cols[3].getAttribute('aria-label')).toContain('partial period');
  });

  it('mentions the previous period when it is shown', () => {
    render(POINTS);
    expect(el.querySelector('g[role="button"]')?.getAttribute('aria-label')).toContain('previous period 17');
  });

  it('draws column heights exactly proportional to the totals', () => {
    render(POINTS);
    const bars = Array.from(el.querySelectorAll<SVGGElement>('g.bar'));
    const h275 = bars[1].getBBox().height;
    const h550 = bars[2].getBBox().height;
    expect(h550).toBeGreaterThan(0);
    expect(h275 / h550).toBeCloseTo(0.5, 3);
  });

  it('stacks issues and enquiries in their own colours with a gap', () => {
    render(POINTS);
    const segs = Array.from(el.querySelectorAll('g.bar')[0].querySelectorAll('path.seg'));
    expect(segs.map((s) => s.getAttribute('fill'))).toEqual(['var(--c-issue, #ff6b1a)', 'var(--c-enquiry, #7c9cf0)']);
    expect(el.querySelectorAll('g.bar')[2].querySelectorAll('path.seg').length).toBe(1);
  });

  it('hatches gap buckets and outlines partial ones with a dashed edge', () => {
    render([...POINTS, point({ key: '2026-08-03', label: '3 Aug', gap: true })]);
    const pattern = el.querySelector('pattern') as SVGPatternElement;
    expect(pattern).not.toBeNull();
    expect(el.querySelectorAll(`[fill="url(#${pattern.id})"]`).length).toBe(1);
    expect(el.querySelectorAll('g.col.partial .edge').length).toBe(1);
  });

  it('draws previous-period markers, a dashed average and a legend with the partial key', () => {
    render(POINTS);
    expect(el.querySelectorAll('line.prev').length).toBe(4);
    expect(el.querySelector('line.avg')?.getAttribute('stroke-dasharray')).toBeTruthy();
    const legend = Array.from(el.querySelectorAll('.legend li')).map((li) => li.textContent?.trim());
    expect(legend).toEqual(['Issues', 'Enquiries', 'Previous period', 'Average', 'Partial week']);
  });

  it('hides the average with fewer than three complete buckets', () => {
    render(POINTS.slice(2));
    expect(el.querySelector('line.avg')).toBeNull();
  });

  it('emits the point on click and on Enter', () => {
    render(POINTS);
    const picked: string[] = [];
    fixture.componentInstance.pick.subscribe((p) => picked.push(p.key));
    const cols = el.querySelectorAll<SVGGElement>('g[role="button"]');
    cols[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    cols[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(picked).toEqual(['2026-07-13', '2026-07-20']);
  });

  it('shows a tooltip on focus', () => {
    render(POINTS);
    el.querySelectorAll<SVGGElement>('g[role="button"]')[0].dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    expect(el.querySelector('.tip')?.textContent).toContain('21');
  });

  it('includes a visually hidden data table', () => {
    render(POINTS);
    const table = el.querySelector('.sr-only table') as HTMLTableElement;
    expect(table.caption?.textContent?.trim()).toBe('Tickets per week');
    expect(table.tBodies[0].rows.length).toBe(4);
    expect(table.tBodies[0].rows[0].textContent).toContain('21');
  });

  it('renders all-zero data without NaN', () => {
    render([point({}), point({ key: '2026-07-13', label: '13 Jul', prev: 0 })]);
    expect(el.innerHTML).not.toContain('NaN');
    expect(el.querySelectorAll('g[role="button"]').length).toBe(2);
  });
});
