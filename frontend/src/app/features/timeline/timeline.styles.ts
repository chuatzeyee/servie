/**
 * Timeline (Gantt) styles. Column and bar sizes come from --label-w / --bar-h set
 * on .tl by the component (phone initials column, 44px bars on touch screens).
 * Long text is clipped with a fade, never an ellipsis character.
 */
export const TIMELINE_STYLES = `
  :host { display: block; }
  .zoom > button { gap: 4px; padding: 0 var(--s2); }
  .zoom ng-icon { transition: transform var(--dur-2) var(--ease-key); }
  .tl { overflow: hidden; }
  .tl-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; padding-bottom: var(--s2); }
  .tl-head { display: flex; border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 4; background: var(--panel); }
  .tl-label-spacer, .tl-who {
    width: var(--label-w); flex-shrink: 0; position: sticky; left: 0; z-index: 3;
    background: var(--panel); border-right: 1px solid var(--line-soft);
  }
  .tl-day { flex-shrink: 0; display: flex; flex-direction: column; text-align: center; padding: var(--s2) 0; font-size: 12px; color: var(--ink-3); }
  .tl-day.weekend { background: var(--well); }
  .tl-day.today { color: var(--duty); font-weight: 700; }
  .tl-day-n { font-family: var(--font-mono); font-size: 14px; }
  .tl-row { display: flex; border-bottom: 1px solid var(--line-soft); min-height: 54px; }
  .tl-who { padding: var(--s3) var(--s3) 0; font-size: 15px; font-weight: 600; color: var(--ink-2); }
  .tl-name { display: block; overflow: hidden; white-space: nowrap; mask-image: linear-gradient(90deg, #000 calc(100% - 20px), transparent); }
  .tl-avatar { display: none; }
  .tl-canvas { position: relative; flex-shrink: 0; min-height: 54px; }
  .tl-today-line { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--duty); opacity: 0.35; }
  .tl-bar {
    position: absolute; height: var(--bar-h); padding: 0 12px; overflow: hidden; white-space: nowrap; text-align: left;
    border-radius: var(--r1); border: 1px solid var(--line-strong); background: var(--raise);
    font: inherit; font-size: 14px; font-weight: 500; color: var(--ink); cursor: pointer;
    mask-image: linear-gradient(90deg, #000 calc(100% - 16px), transparent);
    box-shadow: var(--neu-key);
    transition: box-shadow var(--dur-2, 240ms) var(--ease-out, ease-out), transform var(--dur-1, 140ms) var(--ease-out, ease-out);
  }
  .tl-bar:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
  /* opaque fills: the today line must not show through bar text */
  .tl-bar[data-status='in_progress'] { border-color: var(--duty); background: color-mix(in srgb, var(--duty) 20%, var(--panel)); }
  .tl-bar[data-status='blocked'] { border-color: var(--danger); background: color-mix(in srgb, var(--danger) 20%, var(--panel)); }
  .tl-bar[data-status='done'] { color: var(--ink-3); text-decoration: line-through; background: var(--panel); }
  .tl-bar.clip-l { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left-style: dashed; }
  .tl-bar.clip-r { border-top-right-radius: 0; border-bottom-right-radius: 0; border-right-style: dashed; }
  .empty { color: var(--ink-3); font-size: 15px; padding: var(--s5); }
  .empty p { margin: 0 0 var(--s3); }
  div.empty { display: flex; flex-direction: column; align-items: flex-start; }
  @media (hover: hover) {
    .tl-bar:hover { box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35); transform: translateY(-1px); z-index: 2; }
    .tl-bar:active { box-shadow: var(--neu-pressed); transform: scale(0.97); }
    .zoom > button:first-child:hover ng-icon { transform: translateX(-2px); }
    .zoom > button:last-child:hover ng-icon { transform: translateX(2px); }
  }
  @media (max-width: 600px) {
    .zl { display: none; }
    .tl-who { display: flex; justify-content: center; padding: var(--s2) 0 0; }
    .tl-name { display: none; }
    .tl-avatar {
      display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 50%;
      background: var(--duty-tint); color: var(--duty); font-size: 12px; font-weight: 700;
    }
    .tl-bar { font-size: 13px; padding: 0 8px; }
  }
`;
