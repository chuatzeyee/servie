/**
 * One overlay recipe for every page sheet (asset detail, scan, leave, keys, templates).
 * Phones (<= 600px) get the global bottom sheet from styles.scss (.sheet, .sheet-grab,
 * drag to dismiss with core/sheet-drag.directive.ts on [data-drag-handle]). Larger
 * screens get a centred modal, or a right-hand drawer with `.sheet.side`.
 * Every geometry property the global phone sheet sets is reset here on purpose.
 */
export const SHEET_STYLES = `
  .scrim {
    position: fixed; inset: 0; z-index: var(--z-sheet, 70); background: rgba(10, 8, 6, 0.6);
    animation: sh-fade var(--dur-2, 240ms) var(--ease-out, ease-out) backwards;
  }
  .sheet {
    position: fixed; z-index: calc(var(--z-sheet, 70) + 1); left: 50%; top: 50%; right: auto; bottom: auto;
    --leave: translate(-50%, calc(-50% + 8px)) scale(0.98);
    transform: translate(-50%, -50%); width: min(480px, calc(100vw - 32px)); max-height: 88dvh;
    overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: var(--s3);
    padding: var(--s5); background: var(--panel); border: 1px solid var(--line-strong); border-radius: var(--r3);
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
    animation: sh-pop var(--dur-2, 240ms) var(--ease-out, ease-out) backwards;
  }
  .sheet.side {
    --leave: translateX(24px);
    left: auto; top: 0; right: 0; bottom: 0; transform: none; width: min(460px, 100vw); max-height: none;
    border-width: 0 0 0 1px; border-radius: 0; animation-name: sh-side;
  }
  .sheet-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); }
  .sheet-head h2 { font-size: 18px; font-weight: 600; margin: 0; }
  .sheet-x {
    display: inline-flex; align-items: center; justify-content: center; flex: none;
    width: 44px; height: 44px; margin: -8px -8px 0 0; border: 0; border-radius: 50%;
    background: transparent; color: var(--ink-3); cursor: pointer; box-shadow: var(--neu-key);
    transition: background-color var(--dur-1, 140ms) ease-out, color var(--dur-1, 140ms) ease-out,
      box-shadow var(--dur-1, 140ms) var(--ease-out, ease-out), transform var(--dur-1, 140ms) var(--ease-out, ease-out);
  }
  .sheet-x ng-icon { transition: transform var(--dur-2, 240ms) var(--ease-key, ease-out); }
  .sheet-x:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .sheet-x:active { background: var(--well); box-shadow: var(--neu-pressed); transform: scale(0.97); }
  @media (hover: hover) {
    .sheet-x:hover { background: var(--raise); color: var(--ink); transform: translateY(-1px); }
    .sheet-x:hover ng-icon { transform: rotate(90deg); }
    .sheet-x:active { transform: scale(0.97); }
  }
  .sheet-grab { display: none; }
  @keyframes sh-fade { from { opacity: 0; } }
  @keyframes sh-pop { from { opacity: 0; transform: translate(-50%, calc(-50% + 8px)) scale(0.98); } }
  @keyframes sh-side { from { opacity: 0; transform: translateX(24px); } }
  @keyframes sh-up { from { transform: translateY(100%); } }
  @media (max-width: 600px) {
    .sheet, .sheet.side {
      --leave: translateY(100%); --leave-o: 1;
      left: 0; right: 0; top: auto; bottom: 0; transform: none; width: 100%; max-height: 92dvh;
      border-width: 1px 1px 0; border-radius: 20px 20px 0 0;
      box-shadow: 0 24px 0 var(--panel), 0 -16px 48px rgba(0, 0, 0, 0.45); /* the first: no gap below when pulled up */
      padding: 0 var(--s4) calc(var(--s4) + env(safe-area-inset-bottom));
      animation: sh-up var(--dur-3, 420ms) var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)) backwards;
    }
    .sheet-grab { display: flex; flex: none; margin: 0 calc(-1 * var(--s4)) calc(-1 * var(--s2)); }
  }
`;
