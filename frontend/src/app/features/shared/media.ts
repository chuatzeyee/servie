import { DestroyRef, Signal, inject, signal } from '@angular/core';

/**
 * Site-wide layout breakpoints (mirrors the comment block in styles.scss):
 * phone <= 600px, tablet <= 1000px (the shell switches to top bar + bottom bar).
 */
export const PHONE_QUERY = '(max-width: 600px)';
export const TABLET_QUERY = '(max-width: 1000px)';
export const COARSE_QUERY = '(pointer: coarse)';

/**
 * A signal that follows a media query live (rotation, window resize), so layout
 * decisions made in TypeScript never go stale. Must be called in an injection context.
 */
export function mediaSignal(query: string): Signal<boolean> {
  const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query) : null;
  const state = signal(mql?.matches ?? false);
  if (mql) {
    const onChange = (e: MediaQueryListEvent) => state.set(e.matches);
    mql.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() => mql.removeEventListener('change', onChange));
  }
  return state.asReadonly();
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
