import { Injectable, signal } from '@angular/core';
import { BAR_COLOUR, browserKey } from './edition';
import { still } from './last-input';

export type Theme = 'dark' | 'light';

interface Turn { readonly ready: Promise<void>; readonly finished: Promise<void> }
/** TypeScript 5.5 does not know view transitions yet. */
type Page = Document & { startViewTransition?: (change: () => void) => Turn };

export const THEME_KEY = browserKey('theme');

/**
 * Dark (the default) or light, remembered per browser. index.html applies the saved theme
 * before first paint; this keeps <html data-theme> and the browser bar colour in step after.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<Theme>(document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark');

  /** What was asked for last; a cross-fade sets `theme` a moment later. */
  private wanted = this.theme();
  private turn: Turn | null = null;

  constructor() {
    this.apply(this.theme());
  }

  toggle(): void {
    const next: Theme = this.wanted === 'light' ? 'dark' : 'light';
    this.wanted = next;
    this.change(() => {
      this.theme.set(next);
      this.apply(next);
    });
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // storage blocked (private mode): the choice lasts for this page only
    }
  }

  /** The page cross-fades as a whole (styles/_motion.scss), rather than each colour in its own time. */
  private change(dress: () => void): void {
    const page = document as Page;
    if (!page.startViewTransition || still()) return dress();
    const { classList } = document.documentElement;
    classList.add('dressing');
    const turn = page.startViewTransition(dress);
    this.turn = turn;
    turn.ready.catch(() => undefined); // one that is skipped rejects
    void turn.finished.finally(() => {
      if (this.turn === turn) classList.remove('dressing');
    });
  }

  private apply(theme: Theme): void {
    const root = document.documentElement;
    if (theme === 'light') root.dataset['theme'] = 'light';
    else delete root.dataset['theme'];
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOUR[theme]);
  }
}
