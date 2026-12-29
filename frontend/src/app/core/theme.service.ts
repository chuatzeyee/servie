import { Injectable, signal } from '@angular/core';
import { BAR_COLOUR, browserKey } from './edition';

export type Theme = 'dark' | 'light';

export const THEME_KEY = browserKey('theme');

/**
 * Dark (the default) or light, remembered per browser. index.html applies the saved theme
 * before first paint; this keeps <html data-theme> and the browser bar colour in step after.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<Theme>(document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark');

  constructor() {
    this.apply(this.theme());
  }

  toggle(): void {
    const next: Theme = this.theme() === 'light' ? 'dark' : 'light';
    this.theme.set(next);
    this.apply(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // storage blocked (private mode): the choice lasts for this page only
    }
  }

  private apply(theme: Theme): void {
    const root = document.documentElement;
    if (theme === 'light') root.dataset['theme'] = 'light';
    else delete root.dataset['theme'];
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOUR[theme]);
  }
}
