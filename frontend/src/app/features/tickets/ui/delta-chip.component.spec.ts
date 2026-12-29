import { TestBed } from '@angular/core/testing';
import { DeltaChipComponent } from './delta-chip.component';

function render(inputs: Record<string, unknown>): HTMLElement {
  const fixture = TestBed.createComponent(DeltaChipComponent);
  Object.entries(inputs).forEach(([k, v]) => fixture.componentRef.setInput(k, v));
  fixture.detectChanges();
  return fixture.nativeElement.querySelector('.delta') as HTMLElement;
}

describe('DeltaChipComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [DeltaChipComponent] }));

  it('renders a rise with glyph, percent and signed absolute', () => {
    const el = render({ pct: 12, abs: 10 });
    expect(el.getAttribute('data-text')).toBe('12.0% (+10)');
    expect(el.getAttribute('aria-label')).toContain('up 12 percent');
    expect(el.classList).toContain('bad');
  });

  it('renders a fall as good for volume metrics', () => {
    const el = render({ pct: -8.5, abs: -1234 });
    expect(el.getAttribute('data-text')).toBe('8.5% (-1,234)');
    expect(el.getAttribute('aria-label')).toContain('down 8.5 percent');
    expect(el.classList).toContain('good');
  });

  it('reverses the colour when up is good and stays neutral for shares', () => {
    expect(render({ pct: 5, goodWhen: 'up' }).classList).toContain('good');
    expect(render({ pct: 5, goodWhen: 'neutral' }).classList).toContain('neutral');
  });

  it('says No comparison when there is nothing to compare', () => {
    const el = render({ pct: null, abs: null });
    expect(el.textContent?.trim()).toBe('No comparison');
    expect(el.getAttribute('aria-label')).toBe('no comparison');
  });

  it('marks an item with nothing in the comparison period as New', () => {
    const el = render({ pct: null, abs: 4, isNew: true });
    expect(el.textContent?.trim()).toBe('New');
    expect(el.getAttribute('aria-label')).toBe('new, +4');
  });

  it('shows the count change alone when the base is too small for a percentage', () => {
    const el = render({ pct: null, abs: -4 });
    expect(el.textContent?.trim()).toBe('-4');
    expect(el.classList).toContain('good');
    expect(el.getAttribute('aria-label')).toBe('-4, too few to compare as a percentage');
  });

  it('says No change for an unchanged value', () => {
    const el = render({ pct: 0, abs: 0 });
    expect(el.textContent?.trim()).toBe('No change');
    expect(el.getAttribute('aria-label')).toBe('no change');
  });

  it('drops the absolute change in compact mode', () => {
    const el = render({ pct: 12, abs: 10, compact: true });
    expect(el.querySelector('.abs')).toBeNull();
  });
});
