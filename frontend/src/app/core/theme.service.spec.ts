import { TestBed } from '@angular/core/testing';
import { THEME_KEY, ThemeService } from './theme.service';

type Turning = { startViewTransition?: unknown };

describe('ThemeService', () => {
  const page = document as unknown as Turning;
  // the page turns at once, so that nothing here waits for a frame
  beforeEach(() => (page.startViewTransition = (change: () => void) => (change(), { ready: Promise.resolve(), finished: Promise.resolve() })));

  afterEach(() => {
    delete page.startViewTransition; // the browser's own again
    delete document.documentElement.dataset['theme'];
    localStorage.removeItem(THEME_KEY);
  });

  it('starts dark, toggles to light and back, and remembers the choice', () => {
    const theme = TestBed.inject(ThemeService);
    expect(theme.theme()).toBe('dark');

    theme.toggle();
    expect(theme.theme()).toBe('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(localStorage.getItem(THEME_KEY)).toBe('light');

    theme.toggle();
    expect(theme.theme()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBeUndefined();
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  it('pressed twice before the first cross-fade has begun, goes there and back, and is dressed until the last one ends', async () => {
    const turns: { change: () => void; end: () => void }[] = [];
    page.startViewTransition = (change: () => void) => {
      let end!: () => void;
      const finished = new Promise<void>((done) => (end = done));
      turns.push({ change, end });
      return { ready: Promise.reject(new Error('skipped')), finished };
    };
    dispatchEvent(new Event('pointerdown'));
    const theme = TestBed.inject(ThemeService);
    const dressing = () => document.documentElement.classList.contains('dressing');
    theme.toggle();
    theme.toggle();
    turns.forEach((turn) => turn.change());
    expect(theme.theme()).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    turns[0].end();
    await Promise.resolve().then(() => undefined);
    expect(dressing()).toBeTrue();
    turns[1].end();
    await new Promise((done) => setTimeout(done));
    expect(dressing()).toBeFalse();
  });

  it('changes at once after a key press', () => {
    const turn = (page.startViewTransition = jasmine.createSpy('startViewTransition'));
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const theme = TestBed.inject(ThemeService);
    theme.toggle();
    expect(theme.theme()).toBe('light');
    expect(turn).not.toHaveBeenCalled();
    dispatchEvent(new Event('pointerdown'));
  });
});
