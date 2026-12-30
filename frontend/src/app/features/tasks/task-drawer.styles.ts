/**
 * Task editor: right-hand drawer on desktop and tablet, a bottom sheet on phones
 * (slides up, grab handle drags to dismiss). Scrim z 60, drawer z 61.
 */
export const TASK_DRAWER_STYLES = `
  .scrim { position: fixed; inset: 0; z-index: var(--z-sheet, 70); background: rgba(10, 8, 6, 0.6); animation: td-fade var(--dur-2, 240ms) ease-out both; }
  .drawer {
    --leave: translateX(40px);
    position: fixed; top: 0; right: 0; bottom: 0; z-index: calc(var(--z-sheet, 70) + 1); width: min(700px, 100vw); max-height: 100dvh;
    display: flex; flex-direction: column; background: var(--panel); border-left: 1px solid var(--line);
    box-shadow: -24px 0 64px rgba(0, 0, 0, 0.4);
    animation: td-side 280ms var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)) both;
  }
  .sheet-grab { display: none; }
  .drawer-head {
    display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3);
    padding: var(--s5) var(--s6) var(--s4); border-bottom: 1px solid var(--line-soft);
  }
  .drawer-kicker { font-size: 12px; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--duty); }
  .drawer-head h2 { font-size: 21px; margin-top: 6px; line-height: 1.3; }
  .close-x { flex: none; margin: -6px -10px 0 0; }
  .drawer-body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: var(--s5) var(--s6); display: flex; flex-direction: column; gap: var(--s6); }
  .title-input { font-size: 19px; font-weight: 600; padding: 14px 16px; }
  .row-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s4); }
  .row-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s4); }
  .row-2 > *, .row-3 > * { min-width: 0; }
  input[type='date'].input { min-width: 0; width: 100%; }

  .huddle-flag {
    display: flex; align-items: center; gap: var(--s3); padding: var(--s4); cursor: pointer;
    background: var(--well); border: 1px solid var(--line); border-radius: var(--r2); box-shadow: var(--neu-key);
    transition: border-color var(--dur-1, 140ms) ease-out, background-color var(--dur-1, 140ms) ease-out,
      box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
  }
  .huddle-flag:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
  /* latched: the key stays in while the task is flagged */
  .huddle-flag.flag-on { background: var(--duty-tint); border-color: var(--duty); box-shadow: var(--neu-pressed); }
  .huddle-flag input { width: 18px; height: 18px; accent-color: var(--duty); }
  .flag-glyph { color: var(--duty); transition: transform var(--dur-2) var(--ease-key); }
  .huddle-flag strong { display: block; font-size: 16px; }
  .huddle-flag small { color: var(--ink-3); font-size: 14px; }

  .danger-zone { padding-top: var(--s4); border-top: 1px solid var(--line-soft); }
  .error { color: var(--danger); background: var(--danger-tint); border-radius: var(--r2); padding: var(--s3) var(--s4); font-size: 14px; }
  .drawer-foot {
    display: flex; justify-content: flex-end; gap: var(--s3); padding: var(--s4) var(--s6);
    border-top: 1px solid var(--line-soft); background: var(--panel);
  }

  @keyframes td-fade { from { opacity: 0; } }
  @keyframes td-side { from { opacity: 0.6; transform: translateX(40px); } }
  @keyframes td-up { from { transform: translateY(100%); } }
  @media (hover: hover) {
    .huddle-flag:hover { border-color: var(--line-strong); }
    .huddle-flag:not(.flag-on):hover { transform: translateY(-1px); }
    .huddle-flag:hover .flag-glyph { transform: scale(1.1); }
  }

  @media (max-width: 1000px) {
    .drawer-head { padding: var(--s4) var(--s5) var(--s3); }
    .drawer-body { padding: var(--s4) var(--s5); gap: var(--s5); }
    .drawer-foot { padding: var(--s3) var(--s5) calc(var(--s3) + env(safe-area-inset-bottom)); }
  }

  @media (max-width: 600px) {
    .drawer {
      --leave: translateY(100%); --leave-o: 1;
      top: calc(12px + env(safe-area-inset-top)); width: 100%; border-left: 0; border-top: 1px solid var(--line-strong);
      border-radius: 16px 16px 0 0; box-shadow: 0 24px 0 var(--panel), 0 -12px 48px rgba(0, 0, 0, 0.45);
      animation: td-up 280ms var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)) both;
    }
    .sheet-grab { display: flex; flex: none; }
    .drawer-head { align-items: center; padding: 0 var(--s4) var(--s2); }
    .drawer-head h2 { display: none; }
    .drawer-body { padding: var(--s4); }
    .title-input { font-size: 17px; }
    .row-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s3); }
    .row-2 { grid-template-columns: minmax(0, 1fr); gap: var(--s3); }
    .wide-first > :first-child, .wide-last > :last-child { grid-column: 1 / -1; }
    .danger-zone .btn { width: 100%; }
    .drawer-foot { padding: var(--s3) var(--s4) calc(var(--s3) + env(safe-area-inset-bottom)); }
    .drawer-foot .btn { flex: 1; }
  }
`;
