import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CountUpDirective, formatCount } from './count-up.directive';

describe('formatCount', () => {
  it('adds thousands separators to integers', () => {
    expect(formatCount(12345)).toBe('12,345');
    expect(formatCount(1073.6)).toBe('1,074');
  });

  it('keeps one decimal for dec1 and pct1', () => {
    expect(formatCount(4.25, 'dec1')).toBe('4.3');
    expect(formatCount(57.4, 'pct1')).toBe('57.4%');
    expect(formatCount(1234.5, 'pct1')).toBe('1,234.5%');
  });
});

@Component({ standalone: true, imports: [CountUpDirective], template: '<b [appCountUp]="value" [countUpFrom]="from"></b>' })
class Host {
  value: number | null = 100;
  from: number | null = null;
}

describe('CountUpDirective', () => {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

  function create(from: number | null = null, value: number | null = 100) {
    const fixture = TestBed.createComponent(Host);
    Object.assign(fixture.componentInstance, { from, value });
    fixture.detectChanges();
    const shown = () => fixture.nativeElement.textContent as string;
    const set = (next: number) => { fixture.componentInstance.value = next; fixture.detectChanges(); };
    return { shown, set };
  }

  beforeEach(() => {
    dispatchEvent(new Event('pointerdown')); // the last thing used is a pointer
    const real = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake((query) => (query.includes('reduced-motion') ? ({ matches: false } as MediaQueryList) : real(query)));
  });
  afterEach(() => dispatchEvent(new Event('pointerdown')));

  it('shows the first value at once, also when it arrives late', () => {
    expect(create().shown()).toBe('100');
    const late = create(null, null);
    late.set(80);
    expect(late.shown()).toBe('80');
  });

  it('passes through the values between when the value changes', async () => {
    const { shown, set } = create();
    set(1000);
    expect(shown()).toBe('100');
    await wait(120);
    const between = Number(shown().replace(',', ''));
    expect(between).toBeGreaterThan(100);
    expect(between).toBeLessThan(1000);
    await wait(500);
    expect(shown()).toBe('1,000');
  });

  it('counts from the figure that is named', () => {
    expect(create(0).shown()).toBe('0');
  });

  it('shows a value changed by keyboard at once', () => {
    const { shown, set } = create();
    dispatchEvent(new Event('keydown'));
    set(1000);
    expect(shown()).toBe('1,000');
  });
});
