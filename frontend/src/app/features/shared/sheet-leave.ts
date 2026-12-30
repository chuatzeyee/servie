import { animate, group, query, style, transition, trigger } from '@angular/animations';
import { still } from '../../core/last-input';

const OUT = '140ms cubic-bezier(0.22, 1, 0.36, 1)'; // --dur-1, --ease-out
const any = { optional: true };

/** Only closing is animated here (the way in is CSS), and only when something may move. */
export function leaving(_from: string, to: string): boolean {
  return to === 'void' && !still();
}

/**
 * A sheet or drawer that `@if` removes leaves the way it came. On the component that holds the .scrim and the .sheet:
 * `animations: [SHEET_LEAVE], host: { '[@sheet]': '' }`. Where it goes is --leave (and --leave-o, its last opacity) in
 * the styles, so the breakpoints decide. The page behind can be clicked at once.
 */
export const SHEET_LEAVE = trigger('sheet', [
  transition(leaving, [
    group([
      query('.scrim', [style({ pointerEvents: 'none' }), animate(OUT, style({ opacity: 0 }))], any),
      query('.sheet, .drawer', [
        style({ pointerEvents: 'none' }),
        animate(OUT, style({ opacity: 'var(--leave-o, 0)', transform: 'var(--leave)' })),
      ], any),
    ]),
  ]),
]);
