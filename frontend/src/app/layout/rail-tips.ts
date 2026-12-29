// Tooltips of the folded sidebar (the icon rail). They are `position: fixed`, so the scrolling nav
// cannot clip them; but a fixed box with no `top` sits at its static position, which Chrome works out
// as if the nav had not scrolled. So each link carries its own viewport y in --tip-y (the rail
// styles centre the tooltip on it): set when the pointer or keyboard focus reaches the link, and set
// again on every link whenever the nav scrolls (the hovered or focused link moves with it).

export const TIP_Y = '--tip-y';

/** The viewport y of a link's middle, as a CSS length. */
export function tipY(rect: Pick<DOMRectReadOnly, 'top' | 'height'>): string {
  return `${Math.round(rect.top + rect.height / 2)}px`;
}

export function placeTip(link: HTMLElement): void {
  link.style.setProperty(TIP_Y, tipY(link.getBoundingClientRect()));
}

/**
 * Keeps --tip-y right on the nav's links while `active()` (the rail is folded); returns the teardown.
 * Delegated, so links added or replaced later are covered too.
 */
export function trackRailTips(nav: HTMLElement, active: () => boolean): () => void {
  const onTarget = (e: Event): void => {
    if (!active() || !(e.target instanceof Element)) return;
    const link = e.target.closest('a');
    if (link && nav.contains(link)) placeTip(link);
  };
  const onScroll = (): void => {
    if (active()) nav.querySelectorAll<HTMLElement>('a').forEach(placeTip);
  };
  nav.addEventListener('pointerover', onTarget, { passive: true });
  nav.addEventListener('focusin', onTarget);
  nav.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    nav.removeEventListener('pointerover', onTarget);
    nav.removeEventListener('focusin', onTarget);
    nav.removeEventListener('scroll', onScroll);
  };
}
