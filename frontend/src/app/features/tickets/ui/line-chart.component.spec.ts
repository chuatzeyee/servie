import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LineChartComponent, LineSeries } from './line-chart.component';

const LABELS = ['Jan', 'Feb', 'Mar', 'Apr'];
const SERIES: LineSeries[] = [
  { name: 'This year', values: [120, 140, null, 160], style: 'solid' },
  { name: 'Last year', values: [100, 110, 130, 150], style: 'dashed' },
];

describe('LineChartComponent', () => {
  let fixture: ComponentFixture<LineChartComponent>;
  let el: HTMLElement;

  function render(series: LineSeries[]): void {
    fixture = TestBed.createComponent(LineChartComponent);
    fixture.componentRef.setInput('label', 'Monthly tickets');
    fixture.componentRef.setInput('labels', LABELS);
    fixture.componentRef.setInput('series', series);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => TestBed.configureTestingModule({ imports: [LineChartComponent] }));

  it('shows a legend for two or more series only', () => {
    render(SERIES);
    expect(Array.from(el.querySelectorAll('.legend li')).map((li) => li.textContent?.trim())).toEqual(['This year', 'Last year']);
    render(SERIES.slice(0, 1));
    expect(el.querySelector('.legend')).toBeNull();
  });

  it('breaks a line at missing values and dashes dashed series', () => {
    render(SERIES);
    const paths = el.querySelectorAll('path.line');
    expect(paths.length).toBe(2);
    expect((paths[0].getAttribute('d')?.match(/M/g) ?? []).length).toBe(2);
    expect(paths[1].getAttribute('stroke-dasharray')).toBeTruthy();
  });

  it('shows every series in the crosshair readout on focus and moves with arrow keys', () => {
    render(SERIES);
    const plot = el.querySelector('g.plot') as SVGGElement;
    plot.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    const tip = () => el.querySelector('.tip')?.textContent ?? '';
    expect(tip()).toContain('Apr');
    expect(tip()).toContain('160');
    expect(tip()).toContain('150');
    expect(el.querySelector('line.cross')).not.toBeNull();
    plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(tip()).toContain('Mar');
    // a series with no value here (e.g. Trends' incomplete-month segment) is left out of the readout
    expect(tip()).toContain('130');
    expect(tip()).not.toContain('This year');
  });

  it('says so when no series has a value at the cursor', () => {
    render([{ name: 'Empty', values: [null, null, null, null], style: 'solid' }]);
    (el.querySelector('g.plot') as SVGGElement).dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    expect(el.querySelector('.tip')?.textContent).toContain('No data');
  });

  it('includes a visually hidden data table', () => {
    render(SERIES);
    const table = el.querySelector('.sr-only table') as HTMLTableElement;
    expect(table.tHead?.textContent).toContain('Last year');
    expect(table.tBodies[0].rows.length).toBe(4);
  });

  it('renders all-null series without NaN', () => {
    render([{ name: 'Empty', values: [null, null, null, null], style: 'solid' }]);
    expect(el.innerHTML).not.toContain('NaN');
  });
});
