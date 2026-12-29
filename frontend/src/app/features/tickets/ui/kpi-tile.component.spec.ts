import { TestBed } from '@angular/core/testing';
import { KpiTileComponent } from './kpi-tile.component';

function create(inputs: Record<string, unknown>, observe = false) {
  const fixture = TestBed.createComponent(KpiTileComponent);
  const picks: number[] = [];
  if (observe) fixture.componentInstance.pick.subscribe(() => picks.push(1));
  fixture.componentRef.setInput('label', 'Tickets');
  Object.entries(inputs).forEach(([k, v]) => fixture.componentRef.setInput(k, v));
  fixture.detectChanges();
  return { el: fixture.nativeElement as HTMLElement, picks };
}

/** The settled figure (the visible one counts up to it). */
function valueText(el: HTMLElement): string | undefined {
  return (el.querySelector('.value .final') ?? el.querySelector('.value'))?.textContent?.trim();
}

describe('KpiTileComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [KpiTileComponent] }));

  it('formats the value with thousands separators', () => {
    const { el } = create({ value: 12345 });
    expect(valueText(el)).toBe('12,345');
  });

  it('says No comparison for a null delta and shows zero as a real value', () => {
    const { el } = create({ value: 0, deltaPct: null });
    expect(valueText(el)).toBe('0');
    expect(el.querySelector('.delta')?.textContent?.trim()).toBe('No comparison');
  });

  it('omits the delta for a figure that is never compared', () => {
    const { el } = create({ value: 26.4, format: 'hours', showDelta: false }, true);
    expect(el.querySelector('.delta')).toBeNull();
    expect(el.querySelector('button')?.getAttribute('aria-label')).toBe('Tickets: 26.4 h');
  });

  it('shows n/a when the value is missing', () => {
    const { el } = create({ value: null });
    expect(valueText(el)).toBe('n/a');
  });

  it('formats hours and percentages', () => {
    expect(valueText(create({ value: 26.46, format: 'hours' }).el)).toBe('26.5 h');
    expect(valueText(create({ value: 12.5, format: 'pct' }).el)).toBe('12.5%');
  });

  it('renders the delta, sparkline and hint', () => {
    const { el } = create({ value: 93, deltaPct: 12, deltaAbs: 10, spark: [80, 90, 93], hint: '66-122 · within' });
    expect(el.querySelector('.delta')?.getAttribute('data-text')).toBe('12.0% (+10)');
    expect(el.querySelector('tk-sparkline svg')).not.toBeNull();
    expect(el.querySelector('.hint')?.textContent?.trim()).toBe('66-122 · within');
  });

  it('is a plain tile unless pick is observed', () => {
    expect(create({ value: 1 }).el.querySelector('button')).toBeNull();
    const { el, picks } = create({ value: 1 }, true);
    const button = el.querySelector('button') as HTMLButtonElement;
    expect(button).not.toBeNull();
    button.click();
    expect(picks.length).toBe(1);
  });

  // Chrome drops role="table" content from a button's name-from-content, so the sparkline's hidden
  // table never reaches assistive tech inside the tile button; the button must carry the values itself.
  it('names the tile button with the value, delta, every spark value and the hint', () => {
    const { el } = create(
      { value: 1234, deltaPct: 12, deltaAbs: 10, spark: [800, 1200, 1234], hint: '66-122 · within' },
      true,
    );
    const button = el.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe(
      'Tickets: 1,234, up 12 percent (+10), last 3 weeks: 800, 1,200, 1,234 (latest). 66-122 · within',
    );
  });

  it('names the tile button without a comparison or trend when they are missing', () => {
    const { el } = create({ value: null, spark: [5] }, true);
    expect(el.querySelector('button')?.getAttribute('aria-label')).toBe('Tickets: n/a, no comparison');
  });

  it('leaves the plain tile unnamed so its content is read as is', () => {
    expect(create({ value: 1, spark: [1, 2] }).el.querySelector('.tile')?.hasAttribute('aria-label')).toBeFalse();
  });
});
