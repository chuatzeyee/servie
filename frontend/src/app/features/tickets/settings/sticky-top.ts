import { DestroyRef, Injector, NgZone, afterNextRender } from '@angular/core';

/** The Ticket Analyser chrome sticks with this hairline under it. */
const HAIRLINE = 1;

/** Where a stuck element must sit to clear the Ticket Analyser chrome, in px (0 when the chrome scrolls away). */
export function chromeBottom(chrome: HTMLElement | null): number {
  if (!chrome) return 0;
  const style = getComputedStyle(chrome);
  if (style.position !== 'sticky') return 0;
  return Math.max(0, chrome.offsetHeight + (parseFloat(style.top) || 0) + HAIRLINE);
}

/**
 * Keeps `--sticky-top` on `host` equal to the bottom of the stuck Ticket Analyser chrome,
 * so Settings' section nav and rule toolbar stick just below it at every breakpoint.
 */
export function trackStickyTop(host: HTMLElement, injector: Injector): void {
  if (typeof ResizeObserver === 'undefined') return;
  const zone = injector.get(NgZone);
  const destroyRef = injector.get(DestroyRef);
  // the host is attached to the page only after its first render
  afterNextRender(() => zone.runOutsideAngular(() => {
    const chrome = host.closest('.ta')?.querySelector<HTMLElement>('.chrome') ?? null;
    const measure = (): void => host.style.setProperty('--sticky-top', `${chromeBottom(chrome)}px`);
    const observer = new ResizeObserver(measure);
    if (chrome) observer.observe(chrome);
    window.addEventListener('resize', measure, { passive: true });
    measure();
    destroyRef.onDestroy(() => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    });
  }), { injector });
}
