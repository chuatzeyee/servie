/** What was used last, a key or a pointer. What is done by keyboard is done often and fast, so it is answered without motion;
 *  the attribute on <html> says the same to the styles. */
let keys = false;
const say = (now: boolean): void => {
  if (now === keys) return;
  keys = now;
  document.documentElement.toggleAttribute('data-by-keys', now);
};
if (typeof addEventListener === 'function') {
  addEventListener('keydown', () => say(true), { capture: true, passive: true });
  addEventListener('pointerdown', () => say(false), { capture: true, passive: true });
}

/** Nothing is to move: the last thing done was a key press, or the person asked for less motion. Scripted animations
 *  (element.animate, view transitions, Angular's) have to ask: styles/_reduced-motion.scss reaches CSS only. */
export const still = (): boolean => keys || matchMedia('(prefers-reduced-motion: reduce)').matches;
