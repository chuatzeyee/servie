/** Rows that are dragged into order by a grip, or with the arrow keys on it. */
export const REORDER_STYLES = `
  .grip { flex: none; display: grid; place-items: center; width: 32px; height: 36px; padding: 0; border: 0; border-radius: var(--r1); background: none; color: var(--ink-3); cursor: grab; touch-action: none; }
  .grip:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .cdk-drag-preview { border: 1px solid var(--line-strong) !important; border-radius: var(--r2); background: var(--raise); box-shadow: 0 16px 40px -12px rgba(0, 0, 0, 0.5); }
  .cdk-drag-placeholder { opacity: 0.35; }
  .cdk-drop-list-dragging .cdk-drag:not(.cdk-drag-placeholder) { transition: transform var(--dur-2) var(--ease-out); }
  .cdk-drag-animating { transition: transform 180ms var(--ease-out); }
  @media (hover: hover) { .grip:hover { background: var(--raise); color: var(--ink); } }
  @media (pointer: coarse) { .grip { width: 44px; height: 44px; } }
`;

/** The place a grip's arrow key asks for, or null when the key is another one or the row is at the end. */
export function placeAsked(event: KeyboardEvent, index: number, length: number): number | null {
  const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
  if (!step) return null;
  event.preventDefault();
  const to = index + step;
  return to < 0 || to >= length ? null : to;
}
