import { TestBed } from '@angular/core/testing';
import { FigTextComponent } from './fig-text.component';
import { fig, plain, runs } from './text-runs';

describe('text runs and FigTextComponent', () => {
  it('builds runs in reading order, formats counts and drops empty parts', () => {
    const text = runs('up from ', fig(1234), '', ' to ', fig('6%'));
    expect(text).toEqual([
      { text: 'up from ', fig: false }, { text: '1,234', fig: true }, { text: ' to ', fig: false }, { text: '6%', fig: true },
    ]);
    expect(plain(text)).toBe('up from 1,234 to 6%');
    expect(runs('', fig(''))).toEqual([]);
  });

  it('sets only the figures in IBM Plex Mono 600 with tabular figures, the words untouched', () => {
    const fixture = TestBed.createComponent(FigTextComponent);
    fixture.componentRef.setInput('text', runs(fig('6%'), ' fewer than ', fig(500)));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toBe('6% fewer than 500');
    const figs = Array.from(el.querySelectorAll<HTMLElement>('.fig'));
    expect(figs.map((s) => s.textContent)).toEqual(['6%', '500']);
    const style = getComputedStyle(figs[0]);
    expect(style.fontFamily).toContain('IBM Plex Mono');
    expect(style.fontWeight).toBe('600');
    expect(style.fontVariantNumeric).toContain('tabular-nums');
    const words = el.querySelector<HTMLElement>('span:not(.fig)')!;
    expect(getComputedStyle(words).fontFamily).not.toContain('IBM Plex Mono');
  });
});
