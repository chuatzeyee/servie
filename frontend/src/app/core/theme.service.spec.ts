import { TestBed } from '@angular/core/testing';
import { THEME_KEY, ThemeService } from './theme.service';

describe('ThemeService', () => {
  afterEach(() => {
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
});
